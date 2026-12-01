import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, closeSync, fstatSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { LOOP_CONFIRM_RATIO, LOOP_METRICS, LOOP_SAMPLES, isLoopMetric, type LoopFix, type LoopMetric, type SpeedLedger, type SpeedLoopView } from '../shared/speed'
import type { JudgeReview, Suggestion } from '../shared/judge'
import { median } from '../shared/stats'
import type { Ticket } from '../shared/tickets'
import { signLine } from './signing'

const messageLogFile = (agentDir: string) => join(agentDir, 'history', 'messages.jsonl')
function ticketsOf(agentDir: string, pick: (t: Ticket) => boolean): Ticket[] {
  try {
    return ((JSON.parse(readFileSync(join(agentDir, 'tickets.json'), 'utf8')) as { tickets: Ticket[] }).tickets ?? []).filter(pick)
  } catch {
    return []
  }
}

const HOUR = 3600_000
const LOOP_MERGES = 10
const UNRECOGNISED_MS = 6 * HOUR
const GIVE_UP_MS = 3 * 24 * HOUR
const MIN_SAMPLES = 5
const samplesFor = (m: LoopMetric) => (m === 'cpu' ? 12 : LOOP_SAMPLES)

interface LoopState {
  on: boolean
  lastRunAt: string | null
  review: string | null
  open: LoopFix | null
  history: LoopFix[]
}

interface Ship {
  pr: number
  ms: number
  steps: Record<string, number>
  at: number
}

export interface LoopDeps {
  dir: string
  agentDir: string
  deliver: (text: string) => unknown
  startReview: (prompt: string) => Promise<JudgeReview>
  reviews: () => JudgeReview[]
  digest: () => Promise<string>
  medians?: () => Promise<Map<string, { ms: number; n: number }>>
}

const CORRECTED: { pr: number; title: RegExp; note: string }[] = [
  { pr: 862, title: /\blint\b/i, note: 'Baseline wrong: lint is ~2.2 s/run alone (median of 26); the 68 s/run billed chained calls such as `npm run lint; npm run smoke` to lint' }
]

const CPU_NEURATH_ONLY_SINCE = Date.parse('2026-11-18T21:00:00Z')
export const neurathCpu = (cpu: Record<string, number>): number => Math.round(Object.entries(cpu).reduce((a, [k, v]) => (k === 'other' ? a : a + v), 0))

const CPU_AWAKE_SINCE = Date.parse('2026-11-19T12:00:00Z')
const OLD_CPU = 'On the old cpu metric (every hour, sleep and window use mixed in); the cpu metric is now window-idle CPU per awake hour'

function withCorrection(f: LoopFix): LoopFix {
  if (f.metric === 'cpu' && Date.parse(f.sentAt) >= CPU_NEURATH_ONLY_SINCE && Date.parse(f.sentAt) < CPU_AWAKE_SINCE && !f.note?.startsWith(OLD_CPU)) {
    if (f.state === 'open') return { ...f, state: 'baseline wrong', closedAt: new Date().toISOString(), note: OLD_CPU }
    return { ...f, note: f.note ? `${OLD_CPU}. ${f.note}` : OLD_CPU }
  }
  if (f.metric === 'cpu' && f.state === 'open' && Date.parse(f.sentAt) < CPU_NEURATH_ONLY_SINCE)
    return { ...f, state: 'baseline wrong', closedAt: new Date().toISOString(), note: 'Its baseline counted the whole Mac; the cpu metric now counts only Neurath’s own processes' }
  const c = CORRECTED.find((x) => f.landed?.number === x.pr || (x.title.test(f.title) && /68\s*s/.test(`${f.title} ${f.why}`)))
  return c && f.state !== 'baseline wrong' ? { ...f, state: 'baseline wrong', closedAt: f.closedAt ?? new Date().toISOString(), note: c.note } : f
}

const DURATION = /(\d+(?:\.\d+)?)\s*(ms|s|sec|m|min)\b/i
const toMs = (n: number, u: string) => n * (/^ms$/i.test(u) ? 1 : /^m(in)?$/i.test(u) ? 60_000 : 1000)

export function reproduce(text: string, medians: Map<string, { ms: number; n: number }>): string | null {
  const known = [...medians.keys()].filter((k) => k.includes(' ') || k.length > 3).sort((a, b) => b.length - a.length)
  for (const tool of known) {
    const at = text.indexOf(tool)
    if (at < 0) continue
    const d = text.slice(at + tool.length, at + tool.length + 60).match(DURATION)
    if (!d) continue
    const claim = toMs(Number(d[1]), d[2])
    const m = medians.get(tool)!
    if (m.n < 3 || (claim <= 2 * m.ms && claim >= m.ms / 2)) return null
    return `didn't reproduce: claimed ${tool} ${show('ship', claim)}/run, but its median over ${m.n} unchained runs is ${show('ship', m.ms)}`
  }
  return null
}

export class SpeedLoop {
  private file: string
  constructor(private d: LoopDeps) {
    this.file = join(d.dir, 'loop.json')
  }

  private state(): LoopState {
    try {
      const s = JSON.parse(readFileSync(this.file, 'utf8'))
      const history: LoopFix[] = (Array.isArray(s.history) ? s.history : []).map(withCorrection)
      return { on: s.on !== false, lastRunAt: s.lastRunAt ?? null, review: s.review ?? null, open: s.open ? withCorrection(s.open) : null, history }
    } catch {
      return { on: true, lastRunAt: null, review: null, open: null, history: [] }
    }
  }

  private write(s: LoopState): void {
    mkdirSync(this.d.dir, { recursive: true })
    writeFileSync(`${this.file}.tmp`, JSON.stringify(s, null, 2))
    renameSync(`${this.file}.tmp`, this.file)
  }

  on(): boolean {
    return this.state().on
  }

  owns(review: string): boolean {
    const s = this.state()
    return s.review === review || s.open?.review === review || s.history.some((f) => f.review === review)
  }

  setOn(on: boolean): boolean {
    this.write({ ...this.state(), on })
    return on
  }

  view(ledger: SpeedLedger): SpeedLoopView {
    const s = this.state()
    const current: SpeedLoopView['current'] = {}
    for (const m of Object.keys(LOOP_METRICS) as LoopMetric[]) {
      const v = this.samples(m, ledger).slice(-samplesFor(m))
      const med = median(v.map((x) => x.v))
      if (med !== null) current[m] = { value: med, n: v.length }
    }
    const choosing = !!s.review && this.d.reviews().find((r) => r.id === s.review)?.state === 'running'
    const next = s.on && !s.open && !choosing ? (s.lastRunAt ? new Date(Date.parse(s.lastRunAt) + HOUR).toISOString() : new Date().toISOString()) : null
    return { on: s.on, lastRunAt: s.lastRunAt, nextRunAt: next, choosing, open: s.open, history: s.history.slice(0, 20), current }
  }

  async tick(ledger: SpeedLedger): Promise<void> {
    const s = this.state()
    if (!s.on) return
    const now = Date.now()
    if (s.review) {
      const r = this.d.reviews().find((x) => x.id === s.review)
      if (r?.state === 'running') return
      s.review = null
      const sug = r?.state === 'done' ? r.suggestions[0] : undefined
      if (!sug) return this.write(s)
      const metric: LoopMetric = isLoopMetric(sug.metric) ? sug.metric : 'toMerge'
      const before = this.samples(metric, ledger).slice(-samplesFor(metric))
      const baseline = median(before.map((x) => x.v))
      const fix: LoopFix = { review: r!.id, title: sug.title, why: sug.why, metric, baseline, baselineN: before.length, sentAt: new Date(now).toISOString(), landed: null, after: null, afterN: 0, state: 'open', closedAt: null, note: null }
      const failed = this.d.medians ? reproduce(`${sug.title}\n${sug.why}\n${sug.message}`, await this.d.medians().catch(() => new Map())) : null
      if (failed) {
        s.history.unshift({ ...fix, state: 'dropped', closedAt: fix.sentAt, note: failed })
        s.history = s.history.slice(0, 50)
        s.lastRunAt = fix.sentAt
        return this.write(s)
      }
      s.open = fix
      this.write(s)
      await this.d.deliver(briefText(sug, metric, baseline, before.length))
      return
    }
    if (s.open) {
      const closed = s.open.state === 'baseline wrong' ? s.open : this.measure(s.open, ledger, now)
      if (closed) {
        s.history.unshift(s.open)
        s.history = s.history.slice(0, 50)
        s.open = null
        s.lastRunAt = new Date(now).toISOString()
        this.write(s)
        if (closed.state !== 'dropped') await this.d.deliver(resultText(closed))
      } else this.write(s)
      return
    }
    const last = s.lastRunAt ? Date.parse(s.lastRunAt) : 0
    const merges = ledger.accepted.filter((a) => Date.parse(a.mergedAt) > last).length
    if (!(merges >= LOOP_MERGES || (merges >= 1 && now - last >= HOUR))) return
    if (this.d.reviews().some((r) => r.state === 'running')) return
    s.lastRunAt = new Date(now).toISOString()
    this.write(s)
    const prompt = loopPrompt(await this.d.digest(), this.context(ledger, s))
    const r = await this.d.startReview(prompt)
    this.write({ ...this.state(), review: r.id })
  }

  private measure(f: LoopFix, ledger: SpeedLedger, now: number): LoopFix | null {
    const sent = Date.parse(f.sentAt)
    if (!f.landed) {
      const words = keyWords(f.title)
      const hit = [...ledger.accepted]
        .filter((a) => Date.parse(a.mergedAt) > sent)
        .sort((a, b) => a.mergedAt.localeCompare(b.mergedAt))
        .find((a) => matches(words, `${a.title} ${ledger.turns.find((t) => t.key === a.turnKey)?.prompt ?? ''}`))
      if (hit) f.landed = { number: hit.number, title: hit.title, at: hit.mergedAt }
    }
    const from = f.landed ? Date.parse(f.landed.at) : now - sent > UNRECOGNISED_MS ? sent : null
    if (from === null) return null
    if (!f.landed) f.note = 'Its PR wasn’t recognised; measured from when it was sent'
    const need = samplesFor(f.metric)
    const after = this.samples(f.metric, ledger).filter((x) => x.at > from).slice(0, need)
    f.afterN = after.length
    f.after = median(after.map((x) => x.v))
    const done = f.afterN >= need
    if (!done && now - sent < GIVE_UP_MS) return null
    f.closedAt = new Date(now).toISOString()
    if (f.afterN < MIN_SAMPLES || f.after === null || f.baseline === null) {
      f.state = 'dropped'
      f.note = f.baseline === null ? 'No baseline to compare with' : `Only ${f.afterN} samples in 3 days`
    } else {
      f.state = f.after <= f.baseline * LOOP_CONFIRM_RATIO ? 'confirmed' : 'not confirmed'
      if (!done) f.note = `Judged on ${f.afterN} samples after 3 days`
    }
    return f
  }

  private shipCache: { at: number; ships: Ship[] } | null = null

  private ships(): Ship[] {
    if (this.shipCache && Date.now() - this.shipCache.at < 60_000) return this.shipCache.ships
    const dir = process.env.HARNESS_SHIPS_DIR || join(homedir(), '.neurath', 'ships')
    const ships: Ship[] = []
    if (existsSync(dir))
      for (const f of readdirSync(dir)) {
        if (!f.endsWith('.json')) continue
        try {
          const r = JSON.parse(readFileSync(join(dir, f), 'utf8'))
          if (r.state === 'merged' && typeof r.ms === 'number' && r.endedAt) ships.push({ pr: r.pr, ms: r.ms, steps: r.steps ?? {}, at: Date.parse(r.endedAt) })
        } catch {
        }
      }
    ships.sort((a, b) => a.at - b.at)
    this.shipCache = { at: Date.now(), ships }
    return ships
  }

  private samples(m: LoopMetric, ledger: SpeedLedger): { at: number; v: number }[] {
    const out: { at: number; v: number }[] = []
    if (m === 'toMerge') for (const a of ledger.accepted) a.ms !== null && out.push({ at: Date.parse(a.mergedAt), v: a.ms })
    else if (m === 'toWindow') for (const a of ledger.accepted) a.toWindowMs !== null && out.push({ at: Date.parse(a.mergedAt), v: a.toWindowMs })
    else if (m === 'toFirstSave') for (const t of ledger.turns) t.firstSaveMs != null && out.push({ at: Date.parse(t.startedAt), v: t.firstSaveMs })
    else if (m === 'ship') for (const s of this.ships()) out.push({ at: s.at, v: s.ms })
    else for (const h of ledger.procs?.awake?.hours ?? []) h.idle && out.push({ at: Date.parse(h.hour), v: h.idle.total })
    return out.sort((a, b) => a.at - b.at)
  }

  private context(ledger: SpeedLedger, s: LoopState): string {
    const lines: string[] = []
    const tickets = ticketsOf(this.d.agentDir, (t) => t.column !== 'done' && !t.hidden).slice(-40)
    lines.push('Open tickets on the board (being worked on or queued):', ...(tickets.length ? tickets.map((t) => `- [${t.column}] ${t.title}`) : ['- none']))
    const since = Date.now() - 3 * 24 * HOUR
    const msgs = tailLines(messageLogFile(this.d.agentDir), 4 << 20)
      .map((l) => {
        try {
          return JSON.parse(l)
        } catch {
          return null
        }
      })
      .filter((m) => m && Date.parse(m.at) >= since && (m.kind === 'start_task' || m.toName === 'Harness' || m.fromName === 'Speed'))
      .slice(-40)
    lines.push('', 'Tasks started and messages to Harness in the last 3 days (newest last):', ...(msgs.length ? msgs.map((m) => `- ${m.at.slice(0, 16)} ${m.kind} ${m.fromName ?? '?'} → ${m.toName ?? '?'}: ${String(m.text).replace(/\s+/g, ' ').slice(0, 200)}`) : ['- none']))
    const ships = this.ships().slice(-LOOP_SAMPLES)
    if (ships.length) {
      const keys = [...new Set(ships.flatMap((x) => Object.keys(x.steps)))]
      const per = keys.map((k) => `${k} ${((median(ships.map((x) => x.steps[k] ?? 0)) ?? 0) / 1000).toFixed(1)}s`).join(', ')
      lines.push('', `Last ${ships.length} ships on this machine: median ${((median(ships.map((x) => x.ms)) ?? 0) / 1000).toFixed(1)}s; median per step: ${per}.`)
    }
    lines.push('', 'Current medians (latest samples):', ...Object.entries(this.view(ledger).current).map(([k, c]) => `- ${k} (${LOOP_METRICS[k as LoopMetric].label}): ${show(k as LoopMetric, c!.value)} over ${c!.n}`))
    lines.push('', 'Your earlier loop fixes (newest first):', ...(s.history.length ? s.history.slice(0, 10).map((f) => `- "${f.title}" ${f.metric}: ${show(f.metric, f.baseline)} → ${show(f.metric, f.after)} (${f.state}${f.note ? `; ${f.note}` : ''})`) : ['- none yet']))
    return lines.join('\n')
  }
}

const show = (m: LoopMetric, v: number | null) => (v === null ? 'n/a' : LOOP_METRICS[m].unit === '%' ? `${Math.round(v)}%` : v < 60_000 ? `${(v / 1000).toFixed(1)}s` : `${(v / 60_000).toFixed(1)}m`)

const STOP = new Set(['with', 'from', 'that', 'this', 'into', 'when', 'each', 'than', 'them', 'make', 'faster', 'only', 'after', 'before', 'once', 'their', 'what', 'every', 'should', 'instead'])
const keyWords = (t: string) => new Set((t.toLowerCase().match(/[a-z0-9][a-z0-9-]{3,}/g) ?? []).filter((w) => !STOP.has(w)))
function matches(words: Set<string>, text: string): boolean {
  if (words.size === 0) return false
  const have = keyWords(text)
  const hits = [...words].filter((w) => have.has(w)).length
  return hits >= Math.max(Math.min(2, words.size), Math.min(3, Math.ceil(words.size / 2)))
}

function tailLines(file: string, bytes: number): string[] {
  let fd: number
  try {
    fd = openSync(file, 'r')
  } catch {
    return []
  }
  try {
    const size = fstatSync(fd).size
    const len = Math.min(size, bytes)
    const buf = Buffer.alloc(len)
    readSync(fd, buf, 0, len, size - len)
    const lines = buf.toString('utf8').split('\n')
    if (len < size) lines.shift()
    return lines.filter(Boolean)
  } finally {
    closeSync(fd)
  }
}

const OWNER = 'Owner asked for this loop: "What Graydon is doing feels like what Speed should be doing 24/7."'

function briefText(s: Suggestion, m: LoopMetric, baseline: number | null, n: number): string {
  const target = baseline === null ? `Target: lower ${LOOP_METRICS[m].label.toLowerCase()} (no baseline yet).` : `Target: ${LOOP_METRICS[m].label} median ${show(m, baseline)} over the last ${n} → ${show(m, baseline * LOOP_CONFIRM_RATIO)} or less.`
  return `<from-judge name="Speed">
${signLine('Speed')} Speed's always-on loop picked this as the biggest bottleneck nobody is working on; it sends one at a time. ${OWNER} Start it as a task when the task cap allows (as CTO, have Harness start it); it is Speed's proposal, so weigh it as one.

**${s.title}**

${s.why}

${s.message.trim()}

${target}
Title the PR "${s.title}" so Speed recognises it; Speed then measures the next ${samplesFor(m)} samples and reports confirmed or not.
</from-judge>`
}

function resultText(f: LoopFix): string {
  return `<from-judge name="Speed">
${signLine('Speed')} Loop fix "${f.title}"${f.landed ? ` (#${f.landed.number})` : ''}: ${f.state}. ${LOOP_METRICS[f.metric].label} ${show(f.metric, f.baseline)} → ${show(f.metric, f.after)} over ${f.afterN} samples${f.note ? ` (${f.note})` : ''}. No reply needed; the next target comes when it's chosen.
</from-judge>`
}

function loopPrompt(digest: string, context: string): string {
  return `You are the speed agent in Neurath's main loop (docs/main-loop.png in this repo), running its always-on speed loop: measure, pick the one biggest bottleneck, have it fixed, confirm the fix with numbers, repeat. Neurath is an Electron app that agents rebuild while Owner uses it; the target is that a feature he asks for shows up in his running window within about a minute.

Below are the measurements (the ledger, the sessions' trajectories, ship steps, the Mac's CPU), what is already being worked on, and your earlier loop fixes. Pick the single biggest regression or bottleneck that nobody is working on yet (check the tickets and messages below; don't repeat an open or recent proposal, or one of yours that wasn't confirmed, unless the numbers now argue otherwise). Read docs/speed-agent.md first: it records proposals that were declined and why. Read the repo as much as you need to name exact files (CLAUDE.md, CLAUDE.local.md, scripts/, src/backend/). Change nothing. There are no tests and no CI by Owner's choice: don't propose them. Measuring must stay cheap for the Mac. Skip any delay the Mac's sleep explains (the ledger lists the sleep windows, ~/.neurath/agent/speed/sleep.json, and its times that wait on the Mac already leave them out): a dev-follow pause, a slow merge to window or a long "Sending…" that falls inside or right at the edge of a sleep window is not a bottleneck.

Write a short Markdown review (## Verdict, ## Why this one), then exactly one fenced json block, and nothing after it:
\`\`\`json
{"suggestions": [{"title": "…", "why": "…", "message": "…", "details": "…", "metric": "…"}]}
\`\`\`
with exactly one suggestion, or an empty list when the data is too thin or every bottleneck is already being worked on.
- title: a short imperative, under 8 words; the PR will carry it.
- why: one line with the one number that matters.
- message: a ready-to-run brief in at most 4 short Markdown bullets: what to change and in which exact files, and how to verify it by hand or in the ledger. No session ids or time tables.
- details: the evidence for Owner (session ids, steps, times, lines).
- metric: the one number it should lower, one of: ${Object.entries(LOOP_METRICS).map(([k, v]) => `${k} (${v.about})`).join('; ')}.

<context>
${context}
</context>

<measurements>
${digest}
</measurements>
`
}
