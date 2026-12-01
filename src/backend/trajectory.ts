import { statSync } from 'node:fs'
import { logRead, shared } from './gate'
import type { Trajectory, TrajectoryStep, TrajectoryTurn } from '../shared/trajectory'
import { eachLine, parse } from './sessions/jsonl'
import { oneLine, textOf } from './sessions/claude'

const SHOWN = 400

const clipLine = (s: string) => {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > SHOWN ? `${one.slice(0, SHOWN)}…` : one
}

function covered(spans: [number, number][]): number {
  let total = 0
  let end = -Infinity
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    if (b <= end) continue
    total += b - Math.max(a, end)
    end = b
  }
  return total
}

function duration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  const m = Math.floor(ms / 60_000)
  const s = Math.round((ms - m * 60_000) / 1000)
  return m < 60 ? `${m}m${String(s).padStart(2, '0')}s` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
}

const tokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))

const cache = new Map<string, { key: string; value: Trajectory }>()

export async function readTrajectory(path: string, meta: { id: string; title: string }): Promise<Trajectory> {
  const st = statSync(path)
  const key = `${st.size}:${st.mtimeMs}:${meta.title}`
  const hit = cache.get(path)
  if (hit?.key === key) return hit.value
  return shared(`trajectory:${path}:${key}`, () => logRead(() => parseTrajectory(path, meta, key)))
}

async function parseTrajectory(path: string, meta: { id: string; title: string }, key: string): Promise<Trajectory> {
  const steps: TrajectoryStep[] = []
  let origin: number | null = null
  let startedAt: string | null = null
  let last = 0
  let ready = 0
  let turn = 0
  let call: { id: string; step: TrajectoryStep; thinking: string; said: string } | null = null
  const open = new Map<string, TrajectoryStep>()

  await eachLine(path, (line) => {
    const d = parse(line)
    if (!d || d.isSidechain || !d.timestamp) return
    const at = Date.parse(d.timestamp)
    if (Number.isNaN(at)) return
    if (origin === null) {
      origin = at
      startedAt = d.timestamp
    }
    const t = at - origin
    const content = d.message?.content

    if (d.type === 'attachment' && d.attachment?.type) {
      const chars = JSON.stringify(d.attachment).length
      steps.push({ kind: 'context', turn: Math.max(turn, 1), start: t, ms: 0, name: String(d.attachment.type), text: `${chars.toLocaleString('en-US')} characters`, chars })
    } else if (d.type === 'system' && d.subtype === 'compact_boundary') {
      steps.push({ kind: 'context', turn: Math.max(turn, 1), start: t, ms: 0, name: 'compaction', text: 'The conversation so far was summarised' })
    } else if (d.type === 'user') {
      const blocks: any[] = Array.isArray(content) ? content : []
      for (const b of blocks) {
        if (b?.type !== 'tool_result') continue
        const step = open.get(b.tool_use_id)
        if (!step) continue
        open.delete(b.tool_use_id)
        const out = textOf(b.content)
        step.ms = Math.max(0, t - step.start)
        step.result = clipLine(out)
        step.chars = out.length
        if (b.is_error) step.error = true
      }
      const said = typeof content === 'string' ? content : blocks.filter((b) => b?.type === 'text').map((b) => b.text).join('\n')
      if (said.trim()) {
        if (d.isMeta) steps.push({ kind: 'context', turn: Math.max(turn, 1), start: t, ms: 0, name: 'reminder', text: clipLine(said), chars: said.length })
        else {
          turn++
          steps.push({ kind: 'user', turn, start: t, ms: 0, text: clipLine(said), chars: said.length })
        }
      }
    } else if (d.type === 'assistant' && Array.isArray(content)) {
      const id = String(d.message.id ?? d.uuid)
      if (call?.id !== id) {
        const step: TrajectoryStep = { kind: 'assistant', turn: Math.max(turn, 1), start: ready, ms: 0, text: '' }
        call = { id, step, thinking: '', said: '' }
        steps.push(step)
      }
      const u = d.message.usage
      if (u) {
        call.step.outputTokens = u.output_tokens ?? 0
        call.step.contextTokens = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
      }
      call.step.ms = Math.max(call.step.ms, t - call.step.start)
      for (const b of content) {
        if (b?.type === 'text') call.said += `${b.text}\n`
        else if (b?.type === 'thinking') call.thinking += `${b.thinking ?? ''}\n`
        else if (b?.type === 'tool_use') {
          const args = JSON.stringify(b.input ?? {})
          const step: TrajectoryStep = { kind: 'tool', turn: Math.max(turn, 1), start: t, ms: 0, name: String(b.name), text: clipLine(args) }
          open.set(b.id, step)
          steps.push(step)
        }
      }
      const words = call.said.trim() || call.thinking.trim()
      call.step.text = words ? clipLine(words) : '(tool call only)'
      call.step.chars = words.length
    } else return
    if (d.type !== 'attachment' && d.type !== 'system') ready = t
    last = t
  })

  const turns: TrajectoryTurn[] = []
  for (let n = 1; n <= Math.max(turn, steps.length ? 1 : 0); n++) {
    const mine = steps.filter((s) => s.turn === n)
    if (!mine.length) continue
    const start = Math.min(...mine.map((s) => s.start))
    const end = Math.max(...mine.map((s) => s.start + s.ms))
    const model = mine.filter((s) => s.kind === 'assistant')
    const tools = mine.filter((s) => s.kind === 'tool')
    const span = (list: TrajectoryStep[]) => list.map((s) => [s.start, s.start + s.ms] as [number, number])
    turns.push({
      turn: n,
      start,
      ms: end - start,
      modelMs: covered(span(model)),
      toolMs: covered(span(tools)),
      otherMs: Math.max(0, end - start - covered(span([...model, ...tools]))),
      modelCalls: model.length,
      toolCalls: tools.length,
      prompt: mine.find((s) => s.kind === 'user')?.text ?? ''
    })
  }
  const calls = steps.filter((s) => s.kind === 'assistant' && s.contextTokens !== undefined)
  const sum = (f: (t: TrajectoryTurn) => number) => turns.reduce((a, t) => a + f(t), 0)
  const value: Trajectory = {
    id: meta.id,
    title: meta.title,
    startedAt,
    totalMs: last,
    modelMs: sum((t) => t.modelMs),
    toolMs: sum((t) => t.toolMs),
    idleMs: Math.max(0, last - sum((t) => t.ms)),
    modelCalls: sum((t) => t.modelCalls),
    toolCalls: sum((t) => t.toolCalls),
    contextFirst: calls[0]?.contextTokens ?? null,
    contextLast: calls.at(-1)?.contextTokens ?? null,
    turns,
    steps,
    text: ''
  }
  value.text = trajectoryText(value)
  if (cache.size > 8) cache.clear()
  cache.set(path, { key, value })
  return value
}

const stepLine = (s: TrajectoryStep): string => {
  const at = `+${duration(s.start)}`.padEnd(9)
  if (s.kind === 'user') return `${at} USER      ${s.text}`
  if (s.kind === 'context') return `${at} CONTEXT   ${s.name}: ${s.text}`
  if (s.kind === 'assistant')
    return `${at} MODEL     ${duration(s.ms).padEnd(7)} out=${s.outputTokens ?? '?'} ctx=${s.contextTokens ?? '?'}  ${s.text}`
  const used = s.peakCpu !== undefined ? ` [peak ${s.peakCpu}% CPU, ${s.peakMb} MB${s.programs ? `: ${s.programs}` : ''}]` : ''
  return `${at} TOOL      ${duration(s.ms).padEnd(7)} ${s.name} ${s.text} → ${s.result === undefined ? '(no result yet)' : `${s.error ? 'ERROR ' : ''}${s.result}`}${used}`
}

export function trajectoryText(t: Omit<Trajectory, 'text'>): string {
  const out: string[] = []
  out.push(`# Trajectory: ${t.title} (${t.id})`)
  out.push(
    `total ${duration(t.totalMs)} · model ${duration(t.modelMs)} in ${t.modelCalls} calls · tools ${duration(t.toolMs)} in ${t.toolCalls} calls · waiting for a prompt ${duration(t.idleMs)}` +
      (t.contextFirst !== null ? ` · context ${tokens(t.contextFirst)} → ${tokens(t.contextLast ?? t.contextFirst)} tokens` : '')
  )
  out.push('MODEL time runs from the moment a call’s input was ready to its last block; TOOL time from the call to its result. ctx is the input a model call read, cached or not.')
  out.push('', '## Turns')
  for (const turn of t.turns)
    out.push(`${turn.turn}. ${duration(turn.ms)} (model ${duration(turn.modelMs)}/${turn.modelCalls}, tools ${duration(turn.toolMs)}/${turn.toolCalls}, other ${duration(turn.otherMs)})  ${oneLine(turn.prompt)}`)
  const slow = t.steps.filter((s) => s.ms > 0).sort((a, b) => b.ms - a.ms).slice(0, 8)
  if (slow.length) {
    out.push('', '## Slowest steps')
    for (const s of slow) out.push(`turn ${s.turn}  ${stepLine(s).slice(0, 260)}`)
  }
  const heavy = t.steps.filter((s) => (s.peakCpu ?? 0) >= 100).sort((a, b) => (b.peakCpu ?? 0) - (a.peakCpu ?? 0)).slice(0, 8)
  if (t.resources?.recorded) {
    out.push('', '## Heaviest steps')
    out.push(`CPU is percent of one core (this computer has ${t.resources.cores}), summed over the session’s processes and sampled every few seconds; memory is their resident size. Session peak: ${t.resources.peakCpu}% CPU, ${t.resources.peakMb} MB.`)
    for (const s of heavy) out.push(`turn ${s.turn}  ${stepLine(s).slice(0, 320)}`)
    if (!heavy.length) out.push('No tool call used a whole core.')
  }
  let turn = 0
  for (const s of t.steps) {
    if (s.turn !== turn) {
      turn = s.turn
      out.push('', `## Turn ${turn}`)
    }
    out.push(stepLine(s))
  }
  return out.join('\n')
}

export function bottlenecksText(ts: Omit<Trajectory, 'text'>[]): string {
  if (!ts.length) return '# Bottlenecks across sessions\nNo Claude Code sessions to read.'
  const pct = (n: number, of: number) => `${Math.round((100 * n) / Math.max(1, of))}%`
  const out = [`# Bottlenecks across ${ts.length} sessions`, 'Per session: the working time (waiting for a prompt excluded), and the share of it a model call or a tool call was running. Calls run in parallel, so shares can add up past 100%. A long MODEL step with little output is usually the session waiting on a background command, not the model.', '']
  for (const t of ts) {
    const busy = Math.max(1, t.totalMs - t.idleMs)
    const other = Math.max(0, busy - t.modelMs - t.toolMs)
    out.push(
      `- ${t.id.slice(0, 8)} "${oneLine(t.title).slice(0, 70)}": ${duration(busy)} working (model ${pct(t.modelMs, busy)}, tools ${pct(t.toolMs, busy)}, other ${pct(other, busy)}), ${t.modelCalls} model / ${t.toolCalls} tool calls` +
        (t.contextFirst !== null ? `, context ${tokens(t.contextFirst)} → ${tokens(t.contextLast ?? t.contextFirst)}` : '')
    )
  }
  const steps = ts.flatMap((t) => t.steps.filter((s) => s.ms > 0).map((s) => ({ s, id: t.id.slice(0, 8) })))
  out.push('', '## Slowest steps across sessions')
  for (const { s, id } of steps.sort((a, b) => b.s.ms - a.s.ms).slice(0, 15)) out.push(`${id} turn ${s.turn}  ${stepLine(s).slice(0, 220)}`)
  const recurring = new Map<string, { ms: number; count: number; errors: number; sessions: Set<string> }>()
  for (const { s, id } of steps) {
    if (s.kind !== 'tool') continue
    const command = oneLine(s.text).replace(/^\{"command":"/, '').replace(/^cd \S+ && /, '')
    const key = `${s.name} ${command.split(' ').slice(0, 4).join(' ')}`.slice(0, 90)
    const r = recurring.get(key) ?? { ms: 0, count: 0, errors: 0, sessions: new Set<string>() }
    r.ms += s.ms
    r.count++
    if (s.error) r.errors++
    r.sessions.add(id)
    recurring.set(key, r)
  }
  const shared = [...recurring.entries()].filter(([, r]) => r.sessions.size >= 2).sort((a, b) => b[1].ms - a[1].ms).slice(0, 15)
  if (shared.length) {
    out.push('', '## Tool steps recurring across sessions (total time, count, failures, sessions)')
    for (const [what, r] of shared) out.push(`- ${duration(r.ms)} ${r.count}x${r.errors ? ` ${r.errors} failed` : ''} in ${r.sessions.size}: ${what}`)
  }
  return out.join('\n')
}
