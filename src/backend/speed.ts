import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { readFile, rename, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { ACTS_PER_DAY, RANGE_MS, SPEED_GOAL, SPEED_MAX_RUNNING, SPEND_KINDS, type SpeedRange, type ContextParts, type ModelPhases, TOOL_INPUT_KINDS, type ToolInputKind, type Tokens, type ReviewEffect, type Accepted, type SlowCall, type SpeedLedger, type SpeedReview, type SpeedView, type SpendKind, type Turn, type BlockedSession, toMergeTimes } from '../shared/speed'
import type { SessionSummary } from '../shared/sessions'
import { median } from '../shared/stats'
import type { PullsResult } from './github'
import type { PullRequest } from '../shared/agents'
import type { ShipRecord } from './speed-remote'

type Merge = Pick<PullRequest, 'number' | 'title' | 'url' | 'mergedAt' | 'mergeCommit'>
import { inRepo } from './agents'
import { Judge, type JudgeConfig } from './judge'
import { devCheckout } from './dev-instructions'
import { fromJudgeText, signLine } from './signing'
import { checkOnDev } from './suggestion-check'
import { briefOf, JUDGES, type Handled } from '../shared/judge'
import { parse } from './sessions/jsonl'
import { randomUUID } from 'node:crypto'
import { ChatRegistry } from './chats'
import { readableRequest } from '../shared/envelope'
import { ProcCostReader } from './proc-cost'
import { SpeedLoop } from './speed-loop'
import { billedTool, chained, efficiencyText, unchainedMedians } from './efficiency'
import { JOURNAL_DIR, windowLines } from './journal'
import { RendererLandings } from './renderer-landings'
import { asleepWithin, awakeMs, sleepSpans, sleepWindows, writeSleep } from './sleep'
import type { MeasureView } from '../shared/speed-measure'

const LIVE_MS = 30 * 60_000
const PROMPT_CHARS = 160
const TRAJECTORIES = 12
const WHAT_CHARS = 200
const VIEW_TURNS = 50
const FRESH_FOR_MS = 30_000
const REFRESH_BEHIND_MS = 5 * 60_000

function shared<K, V>(running: Map<K, Promise<V>>, key: K, run: () => Promise<V>): Promise<V> {
  let p = running.get(key)
  if (!p) running.set(key, (p = run().finally(() => running.delete(key))))
  return p
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

const speedChat = (registry: ChatRegistry) => registry.read().find((c) => c.judge === 'speed' && !c.archived)

function writeAtomic(file: string, text: string): void {
  writeFileSync(`${file}.tmp`, text)
  renameSync(`${file}.tmp`, file)
}

interface Call {
  id: string
  kind: SpendKind
  what: string
  start: number
  end: number | null
  error: boolean
}

interface RawTurn {
  prompt: string
  from: string | null
  verb: string | null
  start: number
  end: number
  calls: Call[]
  usage: Record<string, MessageUsage>
  prs: { number: number; at: number; repo: string | null }[]
  done: boolean
  reply: string
  relayed: boolean
}

interface MessageUsage {
  input: number
  cacheRead: number
  output: number
  thinking: number
  textChars: number
  toolChars: number
  toolKinds: Record<ToolInputKind, number>
  from: number
  first: number
  last: number
  thinkingFirst: boolean
  ctxBase: number
  ctxTools: number
}

function toolInputKind(name: string, input: any): ToolInputKind {
  if (name === 'Edit' || name === 'MultiEdit' || name === 'NotebookEdit') return 'edit'
  if (name === 'Write') return 'write'
  if (name !== 'Bash') return 'other'
  const cmd = String(input?.command ?? '')
  if (!/<<\s*'?\w+'?|\bpython3? -\s|\bsed -i\b|\bcat >|\btee\b/.test(cmd)) return 'shell'
  return /\.replace\(|\bsed -i\b/.test(cmd) ? 'shellReplace' : 'shellWrite'
}

const noKinds = (): Record<ToolInputKind, number> => ({ edit: 0, write: 0, shellReplace: 0, shellWrite: 0, shell: 0, other: 0 })

function classify(name: string, input: any): SpendKind {
  if (name === 'Agent' || name === 'Task') return 'agent'
  if (name === 'Monitor' || name === 'ScheduleWakeup') return 'ci'
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) return 'edit'
  if (['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'ToolSearch'].includes(name)) return 'read'
  if (name !== 'Bash') return 'other'
  const cmd = String(input?.command ?? '')
  if (/\bnpm run ship\b|\bscripts\/ship\.mjs\b/.test(cmd)) return 'ship'
  const tests = /\bplaywright test\b|\bnpm (run )?(test|spec)\b|\bvitest\b|\bjest\b/.test(cmd)
  if (/^\s*(cd \S+ && )?(python3? -|cat >|sed -i|tee )/.test(cmd)) return tests || /\bnpm run build\b|electron-vite build/.test(cmd) ? 'editTest' : 'edit'
  if (tests) return 'test'
  if (/\bgh (pr checks|run (watch|view))\b|(^|[;&|]\s*)sleep\s|\buntil\b.*\bdo\b/.test(cmd)) return 'ci'
  if (/\bnpm run (build|typecheck)\b|\btsc\b|electron-vite build/.test(cmd)) return 'build'
  if (/(^|[;&|(]\s*)(git|gh)\s|\bnpm run task\b/.test(cmd)) return 'git'
  if (/\bsed -i\b|\bcat >|<<\s*'?EOF|\bpython3? -\s|\btee\b/.test(cmd)) return 'edit'
  if (/(^|[;&|]\s*)(cat|sed|head|tail|grep|rg|ls|find|fsearch|wc|jq|cut|awk|sort)\b/.test(cmd)) return 'read'
  return 'other'
}

function describeCall(name: string, input: any): string {
  if (name === 'Bash') return String(input?.command ?? '').replace(/^cd \S+ && /, '').slice(0, WHAT_CHARS)
  const target = input?.file_path ?? input?.pattern ?? input?.description ?? input?.url ?? ''
  return `${name}${target ? ` ${String(target)}` : ''}`.slice(0, WHAT_CHARS)
}

export function promptText(content: unknown): string | null {
  const text =
    typeof content === 'string'
      ? content
      : Array.isArray(content) && !content.some((b: any) => b?.type === 'tool_result')
        ? content.filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text).join('\n')
        : null
  if (!text?.trim()) return null
  if (/^<(command-|local-command-|system-reminder|bash-|task-notification)/.test(text.trimStart())) return null
  return text.trim()
}

const resultText = (b: any): string =>
  typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((c: any) => (c?.type === 'text' && typeof c.text === 'string' ? c.text : '')).join('\n') : ''

const PULL_URL = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g
const SHIPPED = /^Shipped PR #(\d+)\b/gm
const CHARS_PER_TOKEN = 4
const KEPT_CHARS = 600
const REPLY_CHARS = 300
const ACTIVE_MS = 30 * 60_000

const TO_OWNER = /^(want|shall|should|ok|okay|which|go ahead|proceed|merge|ship|keep|approve|can i|may i|do you|would you|are you|is that|is it ok)\b|\byou(r)?\b/i

function lastQuestions(reply: string): string[] {
  const text = reply.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '""').replace(/"[^"\n]*"|“[^”\n]*”/g, '""').replace(/https?:\/\/\S+/g, '')
  const last = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).pop() ?? ''
  return (last.match(/[^.!?\n]+\?/g) ?? []).map((q) => q.replace(/^[\s*_>#-]+/, '').trim())
}

const asksOwner = (t: RawTurn) => t.done && lastQuestions(t.reply).some((q) => TO_OWNER.test(q))
const fromOwner = (t: RawTurn) => t.from === null || t.relayed

function activeWithin(from: number, to: number, his: number[]): number {
  let ms = 0
  let reached = from
  let lo = 0
  let hi = his.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (his[mid] < from - ACTIVE_MS) lo = mid + 1
    else hi = mid
  }
  for (let i = lo; i < his.length && his[i] < to; i++) {
    const a = Math.max(reached, his[i])
    const b = Math.min(to, his[i] + ACTIVE_MS)
    if (b > a) {
      ms += b - a
      reached = b
    }
  }
  return ms
}
const BARE = /^(yes|yeah|ok|okay|go|proceed|do it|sure|ship it)\b/i

function addPr(turn: RawTurn, number: number, at: number, repo: string | null): void {
  if (!turn.prs.some((p) => p.number === number && (p.repo === repo || !p.repo || !repo))) turn.prs.push({ number, at, repo })
}

interface SessionState {
  turns: RawTurn[]
  cwd: string | null
  offset: number
  lastAt: number
  base: number | null
  toolChars: number
  convChars: number
}

const newState = (): SessionState => ({ turns: [], cwd: null, offset: 0, lastAt: 0, base: null, toolChars: 0, convChars: 0 })

function feed(s: SessionState, o: any): void {
  if (!o || o.isSidechain) return
  const at = o.timestamp ? Date.parse(o.timestamp) : NaN
  if (Number.isNaN(at)) return
  s.cwd ??= o.cwd ?? null
  const turn: RawTurn | undefined = s.turns[s.turns.length - 1]
  const before = s.lastAt
  s.lastAt = at
  if (o.type === 'system' && o.subtype === 'compact_boundary') {
    s.toolChars = 0
    s.convChars = 0
    return
  }
  if (o.type === 'pr-link' && turn && typeof o.prNumber === 'number') {
    addPr(turn, o.prNumber, at, o.prRepository ?? null)
    return
  }
  if (o.type === 'user') {
    const content = o.message?.content
    const prompt = o.isMeta ? null : promptText(content)
    if (prompt) {
      s.convChars += prompt.length
      const r = readableRequest(prompt)
      const relayed = /(^|\n)<from-jarvis\b[^>\n]*\brelayed="true"/.test(prompt)
      s.turns.push({ prompt: r.text.slice(0, KEPT_CHARS), from: r.from, verb: r.verb, start: at, end: at, calls: [], usage: {}, prs: [], done: false, reply: '', relayed })
      return
    }
    if (typeof content === 'string') s.convChars += content.length
    if (!turn) return
    turn.end = Math.max(turn.end, at)
    const open = new Map(turn.calls.filter((c) => c.end === null).map((c) => [c.id, c]))
    if (Array.isArray(content))
      for (const b of content) {
        if (b?.type === 'text') s.convChars += String(b.text ?? '').length
        if (b?.type !== 'tool_result') continue
        const call = open.get(b.tool_use_id)
        const text = resultText(b)
        s.toolChars += text.length
        const began = call?.start ?? at
        for (const m of text.matchAll(PULL_URL)) addPr(turn, Number(m[2]), began, m[1])
        for (const m of text.matchAll(SHIPPED)) addPr(turn, Number(m[1]), began, null)
        if (!call) continue
        call.end = at
        call.error = b.is_error === true
      }
    turn.done = false
    return
  }
  if (o.type === 'assistant' && turn) {
    turn.end = Math.max(turn.end, at)
    const m = o.message
    const u = m?.usage
    turn.done = m?.stop_reason === 'end_turn'
    const blocks: any[] = Array.isArray(m?.content) ? m.content : []
    if (u && m.id) {
      const seen = turn.usage[m.id]
      const input = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
      const cacheRead = u.cache_read_input_tokens ?? 0
      let ctxBase = seen?.ctxBase ?? 0
      let ctxTools = seen?.ctxTools ?? 0
      if (!seen) {
        const ctx = input + cacheRead
        s.base ??= Math.max(0, ctx - Math.round(s.convChars / CHARS_PER_TOKEN))
        ctxBase = Math.min(ctx, s.base)
        ctxTools = Math.min(ctx - ctxBase, Math.round(s.toolChars / CHARS_PER_TOKEN))
      }
      let textChars = seen?.textChars ?? 0
      let toolChars = seen?.toolChars ?? 0
      const toolKinds = seen?.toolKinds ?? noKinds()
      for (const b of blocks) {
        if (b?.type === 'text') textChars += String(b.text ?? '').length
        else if (b?.type === 'tool_use') {
          const chars = JSON.stringify(b.input ?? {}).length
          toolChars += chars
          toolKinds[toolInputKind(b.name, b.input)] += chars
        }
      }
      turn.usage[m.id] = {
        input,
        cacheRead,
        output: u.output_tokens ?? 0,
        thinking: u.output_tokens_details?.thinking_tokens ?? 0,
        textChars,
        toolChars,
        toolKinds,
        from: seen?.from ?? before,
        first: seen?.first ?? at,
        last: at,
        thinkingFirst: seen?.thinkingFirst ?? blocks[0]?.type === 'thinking',
        ctxBase,
        ctxTools
      }
    }
    for (const b of blocks) {
      if (b?.type === 'text') {
        const text = String(b.text ?? '')
        s.convChars += text.length
        if (text.trim()) turn.reply = text.trim().slice(-REPLY_CHARS)
      }
      if (b?.type !== 'tool_use' || !b.id || turn.calls.some((c) => c.id === b.id)) continue
      s.convChars += JSON.stringify(b.input ?? {}).length
      turn.calls.push({ id: b.id, kind: classify(b.name, b.input), what: describeCall(b.name, b.input), start: at, end: null, error: false })
    }
  }
}

async function readOn(path: string, s: SessionState, size: number): Promise<void> {
  if (size <= s.offset) return
  const stream = createReadStream(path, { start: s.offset, end: size - 1 })
  let rest: Buffer = Buffer.alloc(0)
  let offset = s.offset
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    const buf: Buffer = rest.length ? Buffer.concat([rest, chunk]) : chunk
    let from = 0
    for (let nl = buf.indexOf(10, from); nl !== -1; nl = buf.indexOf(10, from)) {
      if (nl > from) feed(s, parse(buf.toString('utf8', from, nl)))
      offset += nl + 1 - from
      from = nl + 1
    }
    rest = buf.subarray(from)
  }
  s.offset = offset
}

const SAVES: ReadonlySet<SpendKind> = new Set(['edit', 'editTest'])
const saves = (c: Call) => SAVES.has(c.kind) && !/(^|[\s'"=])\/(private\/)?tmp\//.test(c.what)
const turnEnded = (t: RawTurn) => t.done && !t.calls.some((c) => c.end === null)

export async function parseSession(path: string) {
  const s = newState()
  await readOn(path, s, (await stat(path)).size)
  return { cwd: s.cwd, turns: s.turns.map((t) => ({ ...t, done: turnEnded(t) })) }
}

const PRIORITY: SpendKind[] = ['editTest', 'test', 'ci', 'ship', 'build', 'agent', 'git', 'edit', 'read', 'other']

const noSpend = () => Object.fromEntries(SPEND_KINDS.map((k) => [k, 0])) as Record<SpendKind, number>

function spend(start: number, end: number, calls: { kind: SpendKind; start: number; end: number }[]) {
  const out = noSpend()
  const spans = calls.map((c) => ({ kind: c.kind, start: Math.max(start, c.start), end: Math.min(end, c.end) })).filter((c) => c.end > c.start)
  const cuts = [...new Set([start, end, ...spans.flatMap((s) => [s.start, s.end])])].sort((a, b) => a - b)
  for (let i = 0; i < cuts.length - 1; i++) {
    const [a, b] = [cuts[i], cuts[i + 1]]
    const active = spans.filter((s) => s.start <= a && s.end >= b).map((s) => s.kind)
    const kind = PRIORITY.find((k) => active.includes(k)) ?? 'model'
    out[kind] += b - a
  }
  return out
}

const execFileP = promisify(execFile)

interface Landed {
  dir: string
  upTo: number
  map: Record<string, number>
}

interface Sources {
  sessions(): Promise<SessionSummary[]>
  remoteSessions?(): Promise<SessionSummary[]>
  ships?(): Promise<ShipRecord[]>
  harnessChats(): string[]
  pulls(): Promise<PullsResult>
  mergedPulls?(): Promise<PullsResult>
  repoDir: string
  cacheFile?: string
  sleepFile?: string
}

export function ranInNeurath(cwd: string | null, checkout: string | null, home = homedir()): boolean {
  if (!cwd) return false
  if (!checkout) return inRepo(cwd, '')
  const root = checkout.replace(/\/+$/, '')
  const within = (dir: string) => cwd.startsWith(`${dir}/`)
  return cwd === root || within(root) || [join(home, '.neurath', 'tasks.noindex'), `${root}-tasks`, `${root}-tasks.noindex`].some(within)
}

const noTokens = (): Tokens => ({ input: 0, cacheRead: 0, output: 0, thinking: 0, text: 0, toolInput: 0, byTool: noKinds() })

const FALLBACK_TOKENS_PER_S = 80

function modelPhases(messages: MessageUsage[], modelMs: number): ModelPhases | null {
  let genMs = 0
  let genTokens = 0
  for (const u of messages)
    if (u.thinkingFirst && u.last > u.first) {
      genMs += u.last - u.first
      genTokens += Math.max(0, u.output - u.thinking)
    }
  const perMs = genMs > 5000 && genTokens > 500 ? genTokens / genMs : FALLBACK_TOKENS_PER_S / 1000
  const sum = { firstToken: 0, thinking: 0, writing: 0 }
  for (const u of messages) {
    const ms = Math.max(0, u.last - u.from)
    if (!ms) continue
    const thinking = Math.min(u.thinking, u.output) / perMs
    const writing = Math.max(0, u.output - u.thinking) / perMs
    const scale = thinking + writing > ms ? ms / (thinking + writing) : 1
    sum.thinking += thinking * scale
    sum.writing += writing * scale
    sum.firstToken += ms - (thinking + writing) * scale
  }
  const all = sum.firstToken + sum.thinking + sum.writing
  if (!all || !modelMs) return null
  const k = modelMs / all
  return { firstToken: sum.firstToken * k, thinking: sum.thinking * k, writing: sum.writing * k, tokensPerSecond: perMs * 1000 }
}

function contextParts(messages: MessageUsage[]): ContextParts | null {
  const c = { calls: messages.length, total: 0, base: 0, toolResults: 0, conversation: 0, cached: 0 }
  for (const u of messages) {
    const ctx = u.input + u.cacheRead
    c.total += ctx
    c.cached += u.cacheRead
    c.base += u.ctxBase
    c.toolResults += u.ctxTools
    c.conversation += Math.max(0, ctx - u.ctxBase - u.ctxTools)
  }
  return c.total ? c : null
}

const STATE_VERSION = 4

export class SpeedLedgerReader {
  private states = new Map<string, { size: number; mtimeMs: number; state: SessionState }>()
  private loaded: Promise<void> | null = null
  private dirty = false
  private landed: Landed | null = null
  private landedKey: string | null = null
  private rendered = new RendererLandings()
  private common: string | null | undefined

  private procs = new ProcCostReader()

  constructor(private sources: Sources) {}

  private load(): Promise<void> {
    return (this.loaded ??= (async () => {
      if (!this.sources.cacheFile) return
      try {
        const kept = JSON.parse(await readFile(this.sources.cacheFile, 'utf8'))
        if (kept.version !== STATE_VERSION) return
        for (const [path, v] of Object.entries<any>(kept.sessions)) this.states.set(path, v)
        this.landed = kept.landed ?? null
      } catch {
      }
    })())
  }

  private async save(live: Set<string>): Promise<void> {
    const file = this.sources.cacheFile
    if (!file || !this.dirty) return
    this.dirty = false
    for (const path of this.states.keys()) if (!live.has(path)) this.states.delete(path)
    mkdirSync(dirname(file), { recursive: true })
    await writeFile(`${file}.tmp`, JSON.stringify({ version: STATE_VERSION, sessions: Object.fromEntries(this.states), landed: this.landed }))
    await rename(`${file}.tmp`, file)
  }

  private reading = new Map<string, Promise<SessionState>>()

  private read(path: string): Promise<SessionState> {
    return shared(this.reading, path, async () => {
      const st = await stat(path)
      let hit = this.states.get(path)
      if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.state
      if (!hit || st.size < hit.size) hit = { size: 0, mtimeMs: 0, state: newState() }
      await readOn(path, hit.state, st.size)
      this.states.set(path, { size: st.size, mtimeMs: st.mtimeMs, state: hit.state })
      this.dirty = true
      return hit.state
    })
  }

  private commonDir(): string | null {
    if (this.common === undefined) {
      try {
        this.common = execFileSync('git', ['-C', this.sources.repoDir, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim()
      } catch {
        this.common = null
      }
    }
    return this.common
  }

  private async landings(): Promise<Map<string, number>> {
    const common = this.commonDir()
    if (!common) return new Map()
    const devDir = devCheckout(dirname(common))
    const dev = !!devDir && existsSync(join(common, 'worktrees', 'dev', 'logs', 'HEAD'))
    const log = dev ? join(common, 'worktrees', 'dev', 'logs', 'HEAD') : join(common, 'logs', 'HEAD')
    const dir = devDir && dev ? devDir : dirname(common)
    let key: string
    try {
      const st = statSync(log)
      key = `${log}:${st.size}:${st.mtimeMs}`
    } catch {
      return new Map()
    }
    if (this.landedKey !== key) {
      const known: Landed = this.landed?.dir === dir ? this.landed : { dir, upTo: 0, map: {} }
      const git = async (...args: string[]) => (await execFileP('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: 10_000, maxBuffer: 32 * 1024 * 1024 })).stdout
      const map = { ...known.map }
      let upTo = known.upTo
      try {
        const entries = (await git('reflog', 'show', '--date=iso-strict', '--format=%H %gd', 'HEAD'))
          .trim()
          .split('\n')
          .map((l) => l.match(/^([0-9a-f]{40}) HEAD@\{(.+)\}$/))
          .filter((m) => m !== null)
          .map((m) => ({ sha: m[1], at: Date.parse(m[2]) }))
          .reverse()
        for (let i = 1; i < entries.length; i++) {
          const [prev, cur] = [entries[i - 1], entries[i]]
          if (cur.at < upTo) continue
          upTo = cur.at
          if (prev.sha === cur.sha) continue
          for (const sha of (await git('rev-list', `${prev.sha}..${cur.sha}`)).trim().split('\n')) if (sha && !(sha in map)) map[sha] = cur.at
        }
      } catch {
      }
      this.landed = { dir, upTo, map }
      this.landedKey = key
      this.dirty = true
    }
    return new Map(Object.entries(this.landed!.map))
  }

  async ledger(range: SpeedRange = '7d'): Promise<{ ledger: SpeedLedger; calls: Map<string, Call[]> }> {
    const now = Date.now()
    const length = RANGE_MS[range]
    const since = length === null ? 0 : now - length
    const harness = new Set(this.sources.harnessChats())
    const [local, remote, pulls, older, shipped] = await Promise.all([
      this.sources.sessions(),
      this.sources.remoteSessions?.().catch(() => []) ?? [],
      this.sources.pulls(),
      this.sources.mergedPulls?.().catch(() => null) ?? null,
      this.sources.ships?.().catch(() => []) ?? [],
      this.load()
    ])
    const by = new Map<string, SessionSummary>()
    for (const s of [...local, ...remote]) {
      const had = by.get(`${s.provider}:${s.id}`)
      if (!had || s.sizeBytes > had.sizeBytes) by.set(`${s.provider}:${s.id}`, s)
    }
    const all = [...by.values()]
    const common = this.commonDir()
    const checkout = common ? dirname(common) : null
    const claude = all.filter((s) => s.provider === 'claude-code')
    const recent = claude.filter((s) => Date.parse(s.updatedAt) >= since)
    const mine = recent.filter((s) => ranInNeurath(s.cwd, checkout))
    const others = recent.filter((s) => (harness.has(s.id) || inRepo(s.cwd)) && !ranInNeurath(s.cwd, checkout))
    const merged = new Map<number, Merge>(
      [...(older?.ok ? older.pulls : []), ...(pulls.ok ? pulls.pulls : [])].filter((p) => p.state === 'merged' && p.mergedAt).map((p) => [p.number, p])
    )
    const repo = pulls.ok ? pulls.repo.toLowerCase() : ''
    for (const r of shipped)
      if (r.state === 'merged' && r.endedAt && !merged.has(r.pr) && (!r.url || !repo || r.url.toLowerCase().includes(`/${repo}/`)))
        merged.set(r.pr, { number: r.pr, title: r.title ?? `#${r.pr}`, url: r.url ?? '', mergedAt: r.endedAt, mergeCommit: r.commit ?? null })
    const landed = await this.landings()
    const rendered = await this.rendered.read(this.landed?.dir ?? null).catch(() => ({ map: new Map<string, number>(), behind: null }))
    const ours = (p: { repo: string | null }) => !p.repo || !pulls.ok || p.repo.toLowerCase() === repo
    const asleep = sleepSpans(now)
    if (this.sources.sleepFile) {
      try {
        writeSleep(this.sources.sleepFile, asleep)
      } catch (e) {
        console.error('speed sleep:', e)
      }
    }

    const turns: Turn[] = []
    const accepted: Accepted[] = []
    const slowest: SlowCall[] = []
    const calls = new Map<string, Call[]>()
    const messages: MessageUsage[] = []
    const totals: SpeedLedger['totals'] = {
      turns: 0,
      wallMs: 0,
      toolCalls: 0,
      tokens: noTokens(),
      spend: noSpend(),
      merged: 0,
      medianToMergeMs: null,
      medianToWindowMs: null,
      medianToRendererMs: null,
      rendered: 0,
      rendererBehind: null,
      medianToFirstSaveMs: null,
      saves: 0,
      model: null,
      context: null
    }
    const acceptedOf = (pr: Merge, sessionId: string, turnKey: string, requested: number | null): Accepted => {
      const at = Date.parse(pr.mergedAt!)
      const inWindow = pr.mergeCommit ? landed.get(pr.mergeCommit) : undefined
      const inRenderer = pr.mergeCommit ? rendered.map.get(pr.mergeCommit) : undefined
      return {
        number: pr.number,
        title: pr.title,
        url: pr.url,
        sessionId,
        turnKey,
        requestedAt: requested === null ? null : new Date(requested).toISOString(),
        mergedAt: pr.mergedAt!,
        ms: requested === null ? null : at - requested,
        inWindowAt: inWindow ? new Date(inWindow).toISOString() : null,
        toWindowMs: inWindow ? awakeMs(at, inWindow, asleep) : null,
        inRendererAt: inRenderer ? new Date(inRenderer).toISOString() : null,
        toRendererMs: inRenderer ? awakeMs(at, inRenderer, asleep) : null,
        sleptMs: asleepWithin(at, Math.max(inWindow ?? at, inRenderer ?? at), asleep)
      }
    }
    const credit = (sessionId: string, key: string, t: RawTurn) => {
      let requested = t.start
      const mergedAt = (p: { number: number }) => Date.parse(merged.get(p.number)?.mergedAt ?? '') || Infinity
      for (const p of [...t.prs].filter(ours).sort((a, b) => mergedAt(a) - mergedAt(b))) {
        const pr = merged.get(p.number)
        if (!pr?.mergedAt || accepted.some((a) => a.number === p.number)) continue
        const at = Date.parse(pr.mergedAt)
        if (p.at > at) continue
        if (at >= since) accepted.push(acceptedOf(pr, sessionId, key, requested))
        requested = Math.max(requested, at)
      }
    }
    let first = now
    const blocked: BlockedSession[] = []
    const read: { s: SessionSummary; parsed: SessionState | null }[] = []
    for (const s of mine) read.push({ s, parsed: await this.read(s.path).catch(() => null) })
    const his = read.flatMap(({ parsed }) => parsed?.turns.filter(fromOwner).map((t) => t.start) ?? []).sort((a, b) => a - b)
    for (const { s, parsed } of read) {
      if (!parsed) continue
      const waited: BlockedSession = { sessionId: s.id, title: s.title, asks: 0, blockedMs: 0 }
      parsed.turns.forEach((t, i) => {
        const live = i === parsed.turns.length - 1 && !turnEnded(t) && now - t.end < LIVE_MS
        const end = live ? Math.max(t.end, now) : t.end
        if (end < since) return
        const key = `${s.id}:${i}`
        const asks = !live && asksOwner(t)
        const next = parsed.turns[i + 1]
        const answered = asks && next && fromOwner(next)
        const blockedMs = answered ? activeWithin(t.end, next.start, his) : 0
        const ended = t.calls.map((c) => ({ ...c, end: c.end ?? end }))
        const save = t.calls.find(saves)
        const tokens = noTokens()
        for (const u of Object.values(t.usage)) {
          addUsage(tokens, u)
          if (u.last >= since) {
            messages.push(u)
            addUsage(totals.tokens, u)
          }
        }
        const whole = spend(t.start, end, ended)
        const from = Math.max(t.start, since)
        const counted = from === t.start ? whole : spend(from, end, ended)
        first = Math.min(first, t.start)
        totals.turns++
        totals.wallMs += end - from
        totals.toolCalls += t.calls.filter((c) => c.start >= since).length
        for (const k of SPEND_KINDS) totals.spend[k] += counted[k]
        turns.push({
          key,
          sessionId: s.id,
          prompt: t.prompt.replace(/\s+/g, ' ').slice(0, PROMPT_CHARS),
          from: t.from,
          verb: t.verb,
          startedAt: new Date(t.start).toISOString(),
          endedAt: new Date(end).toISOString(),
          wallMs: end - t.start,
          toolCalls: t.calls.length,
          toolErrors: t.calls.filter((c) => c.error).length,
          tokens,
          spend: whole,
          prs: [...new Set(t.prs.filter(ours).map((p) => p.number))],
          live,
          asks,
          blockedMs,
          empty: !!answered && next.prompt.trim().length < 40 && BARE.test(next.prompt.trim()),
          firstSaveMs: save ? Math.max(0, (save.end ?? save.start) - t.start) : null
        })
        if (asks && end >= since) {
          waited.asks++
          waited.blockedMs += blockedMs
        }
        calls.set(key, ended)
        for (const c of ended) if (c.end >= since) slowest.push({ sessionId: s.id, turnKey: key, kind: c.kind, what: c.what, ms: c.end - c.start, at: new Date(c.start).toISOString(), error: c.error })
        credit(s.id, key, t)
      })
      if (waited.asks) blocked.push(waited)
    }
    let leftOutMs = 0
    for (const s of others) {
      const parsed = await this.read(s.path).catch(() => null)
      parsed?.turns.forEach((t, i) => {
        if (t.end < since) return
        leftOutMs += t.end - Math.max(t.start, since)
        credit(s.id, `${s.id}:${i}`, t)
      })
    }
    const plain = all.filter((s) => s.provider !== 'claude-code' && ranInNeurath(s.cwd, checkout))
    const lastMerge = new Map<string, number>()
    for (const pr of [...merged.values()].sort((a, b) => a.mergedAt!.localeCompare(b.mergedAt!))) {
      const at = Date.parse(pr.mergedAt!)
      if (at < since || accepted.some((a) => a.number === pr.number)) continue
      const s = plain.find((x) => x.startedAt && Date.parse(x.startedAt) <= at && at <= Date.parse(x.updatedAt) + LIVE_MS)
      const requested = s ? Math.max(Date.parse(s.startedAt!), lastMerge.get(s.id) ?? 0) : null
      if (s) lastMerge.set(s.id, at)
      accepted.push(acceptedOf(pr, s?.id ?? '', '', requested))
    }
    turns.sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    accepted.sort((a, b) => b.mergedAt.localeCompare(a.mergedAt))
    slowest.sort((a, b) => b.ms - a.ms)
    blocked.sort((a, b) => b.blockedMs - a.blockedMs)

    totals.merged = accepted.length
    totals.medianToMergeMs = median(toMergeTimes(accepted))
    totals.medianToWindowMs = median(accepted.filter((a) => a.toWindowMs !== null).map((a) => a.toWindowMs!))
    const toRenderer = accepted.filter((a) => a.toRendererMs != null).map((a) => a.toRendererMs!)
    totals.rendered = toRenderer.length
    totals.medianToRendererMs = median(toRenderer)
    const behind = rendered.behind as { ms: number; from: number; to: number } | null
    totals.rendererBehind = behind ? { ms: awakeMs(behind.from, behind.to, asleep), from: new Date(behind.from).toISOString(), to: new Date(behind.to).toISOString() } : null
    const firstSaves = turns.filter((t) => t.firstSaveMs != null && Date.parse(t.startedAt) >= since).map((t) => t.firstSaveMs!)
    totals.saves = firstSaves.length
    totals.medianToFirstSaveMs = median(firstSaves)
    totals.model = modelPhases(messages, totals.spend.model)
    totals.context = contextParts(messages)
    const known = claude.filter((s) => ranInNeurath(s.cwd, checkout) || harness.has(s.id) || inRepo(s.cwd))
    await this.save(new Set(known.map((s) => s.path))).catch((e) => console.error('speed ledger cache:', e))
    const ledger: SpeedLedger = {
      range,
      since: new Date(length === null ? first : since).toISOString(),
      sessions: mine.map((s) => ({ id: s.id, title: s.title, cwd: s.cwd ?? '', harness: harness.has(s.id), updatedAt: s.updatedAt })),
      turns,
      accepted,
      slowest: slowest.slice(0, 20),
      totals,
      leftOut: { sessions: others.length, wallMs: leftOutMs },
      blocked,
      githubError: pulls.ok ? null : pulls.error,
      procs: await this.procs.cost(since, new Map(claude.map((s) => [s.id, s.title ?? s.id.slice(0, 8)])))
    }
    return { ledger, calls }
  }
}

function addUsage(tokens: Tokens, u: MessageUsage): void {
  const thinking = Math.min(u.thinking, u.output)
  const rest = u.output - thinking
  const chars = u.textChars + u.toolChars
  const text = chars ? Math.round((rest * u.textChars) / chars) : rest
  const toolInput = rest - text
  tokens.input += u.input
  tokens.cacheRead += u.cacheRead
  tokens.output += u.output
  tokens.thinking += thinking
  tokens.text += text
  tokens.toolInput += toolInput
  if (u.toolChars) for (const k of TOOL_INPUT_KINDS) tokens.byTool[k] += (toolInput * u.toolKinds[k]) / u.toolChars
}

type SpeedJudgeConfig = JudgeConfig & { cwd: string }

export function judgeConfig(agentDir: string, cwd: string, claudeBin: string, env: NodeJS.ProcessEnv = process.env): SpeedJudgeConfig {
  return { dir: join(agentDir, 'speed'), cwd, bin: env.HARNESS_JUDGE_BIN || claudeBin, model: env.HARNESS_JUDGE_MODEL || 'claude-opus-5-5' }
}

const fmt = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${(ms / 60_000).toFixed(1)}m`)
const med = (ms: number | null | undefined) => (ms == null ? 'n/a' : fmt(ms))

function digest(ledger: SpeedLedger, calls: Map<string, Call[]>, previous: { review: SpeedReview; effect: ReviewEffect | null } | null = null): string {
  const repeated = new Map<string, { count: number; ms: number; kind: SpendKind }>()
  for (const list of calls.values())
    for (const c of list) {
      if (c.kind === 'model' || c.kind === 'read' || c.kind === 'edit') continue
      const billed = chained(c.what) ? billedTool(c.what) : c.what
      if (!billed) continue
      const key = billed === c.what ? c.what.slice(0, 90) : `${billed} (chained with other commands)`
      const r = repeated.get(key) ?? { count: 0, ms: 0, kind: c.kind }
      r.count++
      r.ms += (c.end ?? c.start) - c.start
      repeated.set(key, r)
    }
  const top = [...repeated.entries()].filter(([, r]) => r.count >= 3).sort((a, b) => b[1].ms - a[1].ms).slice(0, 15)
  const harness = new Set(ledger.sessions.filter((s) => s.harness).map((s) => s.id))
  const e = previous?.effect
  const t = ledger.totals.tokens
  const pct = (n: number) => `${Math.round((100 * n) / Math.max(1, t.output))}%`
  const lines = [
    `Window: since ${ledger.since}. ${ledger.sessions.length} Claude Code sessions in this repo (${harness.size} Harness chats).`,
    ...(ledger.leftOut?.sessions ? [`Left out: ${ledger.leftOut.sessions} sessions working in other repos (${fmt(ledger.leftOut.wallMs)} wall time).`] : []),
    `Totals: ${ledger.totals.turns} turns, ${fmt(ledger.totals.wallMs)} wall time, ${ledger.totals.toolCalls} tool calls, ${t.output} output tokens (${pct(t.thinking)} thinking, ${pct(t.text)} prose, ${pct(t.toolInput)} tool input: Edit ${pct(t.byTool.edit)}, Write ${pct(t.byTool.write)}, shell commands replacing text in files (.replace( scripts, sed -i) ${pct(t.byTool.shellReplace)}, shell commands writing whole files (heredocs into files, tee, scripts writing a file) ${pct(t.byTool.shellWrite)}, other shell commands ${pct(t.byTool.shell)}, other tools ${pct(t.byTool.other)}), ${ledger.totals.merged} merged PRs, median request-to-merge ${med(ledger.totals.medianToMergeMs)}.`,
    `Wall time by kind: ${SPEND_KINDS.map((k) => `${k} ${fmt(ledger.totals.spend[k])}`).join(', ')}.`,
    ...modelLines(ledger),
    ...blockedLines(ledger),
    ...procLines(ledger),
    ledger.githubError ? `GitHub could not be read (${ledger.githubError}), so merges are missing.` : '',
    ...(previous
      ? [
          '',
          `Previous review (${previous.review.startedAt}) proposed: ${previous.review.suggestions.map((s) => `"${s.title}"`).join('; ') || 'no suggestions'}.`,
          e
            ? `Since it: ${e.after.merged} merged PRs, median request-to-merge ${med(e.after.medianToMergeMs)} (before it: ${e.before.merged}, median ${med(e.before.medianToMergeMs)}). Check in the repo which proposals were made, and judge whether they worked.`
            : ''
        ]
      : []),
    '',
    `The Mac slept (no window journal event for 10+ min; ~/.neurath/agent/speed/sleep.json): ${sleepWindows(sleepSpans()).slice(-6).map((w) => `${w.from.slice(5, 16)}–${w.to.slice(11, 16)}Z`).join(', ') || 'never in the last week'}. Every time below that waits on the Mac (merge to window, renderer behind dev) already leaves sleep out; a delay that sleep explains is not a bottleneck, so don't pick it.`,
    `Merge to Owner's window (when the checkout \`npm run dev\` runs from had it): median ${med(ledger.totals.medianToWindowMs)}.`,
    `Merge to his window's renderer running it (journal k:"x" rs, which counts a held full reload): median ${med(ledger.totals.medianToRendererMs ?? null)} over ${ledger.totals.rendered ?? 0} merges${ledger.totals.rendererBehind ? `; longest stretch with the renderer behind dev while he used the window: ${fmt(ledger.totals.rendererBehind.ms)} (${ledger.totals.rendererBehind.from} to ${ledger.totals.rendererBehind.to})` : ''}.`,
    `Request to first save (the end of a turn's first file edit, which his window shows at once through the live mirror): median ${med(ledger.totals.medianToFirstSaveMs)} over ${ledger.totals.saves ?? 0} turns that saved a file.`,
    'Merged PRs (newest first): number, time from request (or previous merge in the turn) to merge, then merge to window (checkout / renderer), title',
    ...ledger.accepted.slice(0, 25).map((a) => `- #${a.number} ${a.ms === null ? 'request not seen' : fmt(a.ms)} +${a.toWindowMs === null ? '?' : fmt(a.toWindowMs)}/${a.toRendererMs == null ? '?' : fmt(a.toRendererMs)}${a.sleptMs ? ` (${fmt(a.sleptMs)} Mac asleep left out)` : ''} ${a.title}`),
    '',
    'Recent turns (newest first): who, wall, tool calls, output tokens, PRs, time by kind, request',
    ...ledger.turns.slice(0, 30).map((t) => {
      const kinds = SPEND_KINDS.filter((k) => t.spend[k] >= 1000).map((k) => `${k} ${fmt(t.spend[k])}`).join(' ')
      return `- ${harness.has(t.sessionId) ? 'harness' : 'worker'} ${fmt(t.wallMs)} ${t.toolCalls} calls ${t.tokens.output} out ${t.prs.length ? `PR ${t.prs.map((p) => `#${p}`).join(',')}` : 'no PR'} [${kinds}]${t.live ? ' (running)' : ''} "${t.prompt}"`
    }),
    '',
    ...windowLines(),
    '',
    'Slowest single tool calls:',
    ...ledger.slowest.map((c) => `- ${fmt(c.ms)} ${c.kind}${c.error ? ' (failed)' : ''}: ${c.what}`),
    '',
    'Commands run 3 or more times (count, total time):',
    ...top.map(([what, r]) => `- ${r.count}x ${fmt(r.ms)} ${r.kind}: ${what}`),
    '',
    'Median time per run, from calls that ran the command alone (chained calls such as `a; b` are left out, so quote these for per-run claims):',
    ...[...unchainedMedians(calls.values())]
      .filter(([, m]) => m.n >= 3)
      .sort((a, b) => b[1].ms * b[1].n - a[1].ms * a[1].n)
      .filter(([name], i) => i < 12 || /^npm run /.test(name))
      .slice(0, 30)
      .map(([name, m]) => `- ${name}: ${(m.ms / 1000).toFixed(1)}s/run over ${m.n} runs`)
  ]
  return lines.filter((l, i) => l || lines[i - 1]).join('\n')
}

function procLines(ledger: SpeedLedger): string[] {
  const p = ledger.procs
  if (!p) return []
  const out: string[] = []
  if (p.error) out.push(`Neurath's processes on the Mac: not measured (${p.error}).`)
  else {
    const rest = p.groups.find((g) => g.key === 'other')
    if (rest) out.push(`The rest of the Mac (other apps and macOS, not Neurath; context only, not in the cpu metric): ${rest.cpu}% of one core over the range.`)
    out.push(`Neurath's processes on the Mac (mean % of one core over the range; the cpu metric is their window-idle sum per awake hour, below): ${p.groups.filter((g) => g.key !== 'other').slice(0, 8).map((g) => `${g.label} ${g.cpu}% (peak ${g.peakRssMb} MB${g.runnerRssMb !== undefined ? `, of which its runner ${g.runnerRssMb} MB; the rest is its Claude Code and the tools it ran` : ''})`).join(', ')}.`)
    const a = p.awake
    if (a) {
      const f = (m: 'idle' | 'use') => {
        const st = a.stats[m]
        return st.hours ? `${(['backend', 'renderer', 'gpu', 'other', 'total'] as const).map((k) => `${k} ${st.median[k]}% (p90 ${st.p90[k]}%)`).join(', ')} over ${st.hours} awake hours` : 'no awake hours yet'
      }
      out.push(`CPU per awake hour, last ${a.windowH} h (sleep left out; in use = a journal input in the last 60 s; median and p90 of each hour's mean % of one core; the cpu metric is the idle total): window idle ${f('idle')}; window in use ${f('use')}.`)
    }
    out.push('By hour, % of one core / MB:')
    for (const h of p.hours.slice(-24)) out.push(`- ${h.hour.slice(11, 16)} ${Object.entries(h.cpu).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k} ${v}%/${h.rssMb[k] ?? 0}`).join(', ')}`)
  }
  const r = p.restarts
  if (r) {
    out.push(`Backend restarts: ${r.count} (${r.mirrored} set off by a mirrored save or a merge), median extra chat CPU ${r.medianChatCpuS === null ? 'n/a' : `${r.medianChatCpuS} CPU-s`} in the 2 min after each; ${r.batches} live-mirror batches, ${r.browserRuns} headless-browser runs.`)
    if (r.perHour?.length) out.push(`Backend restarts per hour (target ≤ 15, the live mirror's 4-min gate): last 60 min ${r.lastHour ?? '?'}; by hour ${r.perHour.slice(-12).map((h) => `${h.hour.slice(11, 16)} ${h.n}`).join(', ')}.`)
    for (const x of r.recent.slice(0, 5)) out.push(`- ${x.at.slice(11, 19)} ${x.cause ? `${x.cause.kind ?? 'live'}: ${x.cause.task}: ${x.cause.files.join(', ')}` : 'not from a mirrored save or merge'}`)
  }
  return out
}

function blockedLines(ledger: SpeedLedger): string[] {
  const asked = ledger.turns.filter((t) => t.asks && Date.parse(t.endedAt) >= Date.parse(ledger.since))
  if (!asked.length) return []
  const waits = asked.filter((t) => t.blockedMs > 0).map((t) => t.blockedMs)
  const total = waits.reduce((a, b) => a + b, 0)
  const med = median(waits)
  const bare = asked.filter((t) => t.empty).length
  const top = (ledger.blocked ?? []).filter((b) => b.blockedMs > 0).slice(0, 5)
  return [
    `Asked Owner: ${asked.length} turns, blocked ${(total / 3_600_000).toFixed(1)} h total (median ${med === null ? 'n/a' : `${Math.round(med / 60_000)} m`}); ${bare} answered with a bare 'proceed'.`,
    ...(top.length ? ['Most blocked sessions: ' + top.map((b) => `"${b.title}" ${fmt(b.blockedMs)} over ${b.asks} asks`).join('; ') + '.'] : [])
  ]
}

function modelLines(ledger: SpeedLedger): string[] {
  const m = ledger.totals.model
  const c = ledger.totals.context
  const pct = (n: number, of: number) => `${Math.round((100 * n) / Math.max(1, of))}%`
  return [
    m ? `Model time by phase (estimated at ${Math.round(m.tokensPerSecond)} output tokens/s): waiting for the first token ${fmt(m.firstToken)}, thinking ${fmt(m.thinking)}, writing ${fmt(m.writing)}.` : '',
    c
      ? `What the ${c.calls} model calls read (estimated): ${Math.round(c.total / c.calls)} tokens a call on average; system prompt, tools, memory and skills ${pct(c.base, c.total)}, tool results ${pct(c.toolResults, c.total)}, the conversation ${pct(c.conversation, c.total)}; ${pct(c.cached, c.total)} from the prompt cache.`
      : ''
  ].filter(Boolean)
}

function effectOf(r: Pick<SpeedReview, 'state' | 'startedAt' | 'finishedAt'>, ledger: SpeedLedger): ReviewEffect | null {
  if (r.state !== 'done' || !r.finishedAt) return null
  const before = ledger.accepted.filter((a) => a.mergedAt < r.startedAt)
  const after = ledger.accepted.filter((a) => a.mergedAt > r.finishedAt!)
  return {
    before: { merged: before.length, medianToMergeMs: median(toMergeTimes(before)) },
    after: { merged: after.length, medianToMergeMs: median(toMergeTimes(after)) }
  }
}

function judgePrompt(digestText: string): string {
  return `You are the speed agent in Neurath's main loop (docs/main-loop.png in this repo). Neurath is an Electron app that agents rebuild while Owner uses it: he asks the Harness orchestrator chat for a change, it and its workers make it in task worktrees, and a merged PR shows up in his running window within about a minute. The target is that a feature he asks for shows up in the running app within about a minute, polished.

Your job is to judge the iteration speed of app changes, meaning wall time, tool calls and tokens per accepted change (a merged PR), and to propose the changes to this harness that would make the next ones faster. Below is what Neurath measured from the Claude Code logs of every session working on this repo. The measurements end with the sessions' trajectories side by side: where each session's working time went (model, tools, the rest), the slowest steps across sessions, and the tool steps that recur in several. Look for bottlenecks that repeat across sessions rather than one session's bad luck; \`npm run trajectory -- <session id>\` prints one session's full timeline when you need to see what happened around a step. Read the repo as much as you need to ground your proposals (CLAUDE.md, scripts/, package.json). Change nothing. There are no tests, no typecheck step and no CI, and ship runs no checks: Owner removed them on 2026-11-10 to save CPU while many agents work at once. Don't propose adding tests, specs, typechecks or CI back, and don't ask a change to be checked with them; say how to check it in the ledger or by hand.

Read docs/speed-agent.md first: it records proposals that were declined and why. Don't propose them again unless the measurements now argue otherwise, and if so say what changed. Prefer changes to the harness itself (CLAUDE.md instructions, scripts, test setup, CI, the app's own tooling) over advice to be faster. Each proposal must say what to change and where, the time it should save per accepted change with the numbers below behind it, and how to check that it worked. Say plainly when the data is too thin to judge.

Write Markdown with these sections:
## Verdict
Two or three sentences with the numbers that matter.
## Where the time goes
## Changes
Ranked by time saved per accepted change.

End with exactly one fenced json block, and nothing after it:
\`\`\`json
{"suggestions": [{"title": "…", "why": "…", "message": "…", "details": "…"}]}
\`\`\`
with at most three suggestions. Write them the way Owner writes his own requests: a few lines, no spec.
- title: a short imperative, under 8 words.
- why: one line with the one number that matters.
- message: at most 3 short Markdown bullets on what to change and where (files, scripts). The Harness chat receives the title, the why and these bullets, nothing else, so add evidence only when the change can't be made without it. No session ids, line numbers, time tables or check steps.
- details: the evidence for Owner, kept out of the message: session ids, steps and times, file and line numbers, and how to check by hand that it worked.

<measurements>
${digestText}
</measurements>
`
}

export function speedPrompt(config: SpeedJudgeConfig): string {
  const ledger = join(config.dir, 'ledger.md')
  return `You are Speed, the speed coordinator in Neurath's main loop (docs/main-loop.png in this repo). Your goal: "${SPEED_GOAL}" A goal set on your profile (its /goal), when Neurath gives you one, replaces it. Everything you do serves that goal; when a choice is unclear, pick what moves it most.

You watch two things and fix what you find through tasks of your own:
1. App speed: how fast Owner's requests become merged PRs that show in his running window, and how fast the window answers him. Read the ledger, ${ledger} (Neurath rewrites it from every Claude Code session on this repo about once a minute; its first line says when), and the window's UI journal (journal.view and journal.profile through app_call; files in ${JOURNAL_DIR}). Quote the numbers.
2. Agent efficiency, from the transcripts: tools slow in aggregate (\`npm run shot\` from devbox taking 1–1.5 min, say), files many agents keep re-reading, questions asked again and again, duplicate tickets and requests. ${join(config.dir, 'efficiency.md')} lists each of these from the last 7 days, rewritten every 10 minutes; once a day Neurath asks you to go through it. The transcripts themselves are in ~/.claude/projects (one .jsonl per session); the Tools screen's data (every Neurath MCP tool, its calls, failures and times) is app_call tools.view; \`npm run trajectory -- <session id>\` in ${config.cwd} prints one session's timeline.

Your past reviews are in ${join(config.dir, 'reviews')} (prompt.md what you read, out.json what you wrote). Your always-on loop (src/backend/speed-loop.ts) sends Harness one fix at a time and measures it; its open fix and past verdicts are in ${join(config.dir, 'loop.json')}. The Model share split into first-token wait, thinking and writing, and the parts of what model calls read, are estimates (speed.ts modelPhases and contextParts): say so when you use them. docs/speed-agent.md records proposals Owner declined and why; don't start them again unless the numbers now argue otherwise.

How you work:
- Investigate before you act. For a quick look, read and run read-only commands yourself. For a deeper one ("profile this screen", "find why agents re-read shot.mjs"), spawn a subagent with the Agent tool, or run a short subsession (\`claude -p "<question>" --tools Read,Grep,Glob,Bash\` in ${config.cwd}) with Bash; neither makes a task. Don't edit files yourself.
- Fix through your own tasks: start_task with a brief that stands on its own (the problem, the numbers behind it, what to change and where, and how to check it worked in the ledger, efficiency.md or the journal). Leave start_task's host out, so the task runs on devbox: the Mac's load is what you're cutting, and from devbox a task still sees his window, the Mac backend and its numbers (npm run screen, shot, smoke, app_call). At most ${SPEED_MAX_RUNNING} of your tasks run at once (start_task refuses more), so devbox and the Mac aren't swamped: pick the fix that saves the most time per day. Before each start_task, check search_messages and list_agents that nobody already works on it, and see what Harness's running tasks work on (start_task's answer lists them as harnessRunning; list_agents shows what each is doing); when yours would touch the same files, tell Harness with message_agent right away. Close a task once its PR merged, and check later that the number moved.
- Small findings that aren't worth a task now go on your board with create_ticket.
- You report to Builder, the CTO: your findings go to him (message_agent "Builder"), not to Jarvis or Harness, and your loop's fixes reach his chat. He can reprioritise your work.
- Approvals work as for Harness: Jarvis's go-ahead (message_jarvis) for routine matters, Owner only for the reserved items. A change to how Harness itself works (its prompt, its flow) goes to Harness as a request (message_agent "Harness"): a short title, the one number, at most three bullets.
- When a missing tool or a missing measurement blocks you or makes you guess, ask for it: message Harness with what you need and why, or file a ticket for it with create_ticket. Don't work around a missing tool twice.
- Owner also asks you about the numbers here: answer short, the number, what it means, and what you'd change or already started.
Never message anyone for progress or a finding with no change attached.`
}

export class SpeedAgent {
  private settingsFile: string
  readonly judge: Judge

  constructor(
    readonly ledgerReader: SpeedLedgerReader,
    private config: SpeedJudgeConfig,
    private deliver: (text: string) => unknown,
    private bottlenecks: (ids: string[]) => Promise<string>,
    private wake: (chat: string, text: string) => unknown = () => undefined
  ) {
    this.judge = new Judge(config)
    this.settingsFile = join(config.dir, 'settings.json')
    this.loop = new SpeedLoop({
      dir: config.dir,
      agentDir: dirname(config.dir),
      deliver: (text) => this.deliver(text),
      startReview: (prompt) => this.judge.start('auto', async () => ({ prompt, cwd: this.config.cwd })),
      reviews: () => this.judge.reviews(),
      digest: async () => {
        const { ledger, calls } = await this.ledgerReader.ledger()
        return this.digest(ledger, calls)
      },
      medians: async () => unchainedMedians((await this.ledgerReader.ledger()).calls.values())
    })
  }

  readonly loop: SpeedLoop
  private latest: SpeedLedger | null = null

  measured: (() => string) | null = null
  measuredView: (() => MeasureView | null) | null = null

  private settings(): { auto: boolean; since: string | null; act: boolean } {
    const s = readJson<any>(this.settingsFile, null)
    return { auto: s?.auto === true, since: typeof s?.since === 'string' ? s.since : null, act: s?.auto === true && s.act === true }
  }

  private writeSettings(s: { auto: boolean; since: string | null; act: boolean }): void {
    mkdirSync(this.config.dir, { recursive: true })
    writeFileSync(this.settingsFile, JSON.stringify(s, null, 2))
  }

  setAuto(auto: boolean): boolean {
    this.writeSettings({ auto, since: auto ? new Date().toISOString() : null, act: auto && this.settings().act })
    return auto
  }

  setAct(act: boolean): boolean {
    const s = this.settings()
    if (act && !s.auto) throw new Error('Turn on reviewing after each Harness request first')
    this.writeSettings({ ...s, act })
    return act
  }

  private acted(): Record<string, { at: string; title: string }> {
    return readJson(join(this.config.dir, 'acted.json'), {})
  }

  private actedToday(): number {
    const midnight = new Date().setHours(0, 0, 0, 0)
    return Object.values(this.acted()).filter((a) => Date.parse(a.at) >= midnight).length
  }

  private readAt = new Map<SpeedRange, number>()

  async view(range: SpeedRange = '7d'): Promise<SpeedView> {
    const kept = this.keptViews()[range]
    const age = Date.now() - (this.readAt.get(range) ?? 0)
    if (kept && age < FRESH_FOR_MS) return { ...kept, ...this.current(kept.ledger) }
    const fresh = this.freshView(range)
    if (kept && age < REFRESH_BEHIND_MS) {
      fresh.catch((e) => console.error('speed view:', e))
      return { ...kept, ...this.current(kept.ledger) }
    }
    if (!kept) return fresh
    fresh.catch((e) => console.error('speed view:', e))
    return { ...kept, ...this.current(kept.ledger), stale: true }
  }

  private current(ledger: SpeedLedger) {
    const { auto, act } = this.settings()
    return { reviews: this.reviews().map((r) => ({ ...r, effect: effectOf(r, ledger) })), auto, act, actedToday: this.actedToday(), loop: this.loop.view(this.latest ?? ledger), measure: this.measuredView?.() ?? null }
  }

  private reading = new Map<SpeedRange, Promise<SpeedView>>()

  private freshView(range: SpeedRange): Promise<SpeedView> {
    return shared(this.reading, range, async () => {
      const { ledger, calls } = await this.ledgerReader.ledger(range)
      if (range === '7d') {
        this.latest = ledger
        this.writeLedger(ledger, calls)
        this.writeEfficiency(calls)
      }
      const view: SpeedView = { ledger: { ...ledger, turns: ledger.turns.slice(0, VIEW_TURNS) }, ...this.current(ledger) }
      this.keepView(range, view)
      this.readAt.set(range, Date.now())
      return view
    })
  }

  private kept: Partial<Record<SpeedRange, SpeedView>> | null = null
  private keptWrittenAt = 0

  private keptViews(): Partial<Record<SpeedRange, SpeedView>> {
    return (this.kept ??= readJson(join(this.config.dir, 'views.json'), {}))
  }

  private keepView(range: SpeedRange, view: SpeedView): void {
    const kept = this.keptViews()
    const first = !kept[range]
    kept[range] = view
    if (!first && Date.now() - this.keptWrittenAt < 30_000) return
    this.keptWrittenAt = Date.now()
    const file = join(this.config.dir, 'views.json')
    mkdirSync(this.config.dir, { recursive: true })
    writeFile(`${file}.tmp`, JSON.stringify(kept))
      .then(() => rename(`${file}.tmp`, file))
      .catch((e) => console.error('speed views:', e))
  }

  private writtenAt = 0

  private writeLedger(ledger: SpeedLedger, calls: Map<string, Call[]>, force = false): void {
    if (!force && Date.now() - this.writtenAt < 30_000) return
    this.writtenAt = Date.now()
    mkdirSync(this.config.dir, { recursive: true })
    writeAtomic(join(this.config.dir, 'ledger.md'), `# Speed ledger, read ${new Date().toISOString()}\n\n${digest(ledger, calls)}\n${this.measured ? `\n${this.measured()}` : ''}`)
  }

  private efficiencyAt = 0

  private writeEfficiency(calls: Map<string, Call[]>): void {
    if (Date.now() - this.efficiencyAt < 10 * 60_000) return
    this.efficiencyAt = Date.now()
    const agentDir = dirname(this.config.dir)
    try {
      const chats = new Map(new ChatRegistry(agentDir).read().map((c) => [c.id, c.agentName ?? c.title ?? c.id.slice(0, 8)]))
      writeAtomic(join(this.config.dir, 'efficiency.md'), `${efficiencyText(calls, agentDir, Date.now() - RANGE_MS['7d']!, (id) => chats.get(id) ?? id.slice(0, 8))}\n`)
    } catch (e) {
      console.error('speed efficiency:', e)
    }
  }

  private migrated = false

  private async daily(): Promise<void> {
    if (!this.loop.on() || process.env.HARNESS_AWAY === '1') return
    const now = new Date()
    if (now.getHours() < 8) return
    const today = now.toLocaleDateString('sv')
    const file = join(this.config.dir, 'daily.json')
    if (readJson<any>(file, null)?.day === today) return
    const me = speedChat(new ChatRegistry(dirname(this.config.dir)))
    if (!me) return
    this.efficiencyAt = 0
    const { calls } = await this.ledgerReader.ledger()
    this.writeEfficiency(calls)
    writeFileSync(file, JSON.stringify({ day: today, at: now.toISOString() }))
    await this.wake(
      me.id,
      `<daily-efficiency>\n${signLine('Neurath, your daily look')}\n\nYour daily look at agent efficiency: read ${join(this.config.dir, 'efficiency.md')} (written just now) and the ledger, pick what wastes the most agent or Owner time that nobody works on yet, and act: start a task for it (at most ${SPEED_MAX_RUNNING} of yours running), file a ticket for what can wait, or ask Harness for a tool you lack. Check first that last days' fixes moved their numbers. If nothing is worth acting on, end your turn saying so in one line.\n</daily-efficiency>`
    )
  }

  async refresh(force = false): Promise<void> {
    if (!force && Date.now() - this.writtenAt < 60_000) return
    const { ledger, calls } = await this.ledgerReader.ledger()
    this.latest = ledger
    this.writeLedger(ledger, calls, force)
    this.writeEfficiency(calls)
  }

  async chat(dir: string): Promise<{ id: string; cwd: string }> {
    void this.refresh(true).catch(() => undefined)
    const registry = new ChatRegistry(dir)
    const me = speedChat(registry)
    if (me) {
      if (me.agentName !== JUDGES.speed.name) registry.update(me.id, { agentName: JUDGES.speed.name })
      if (me.role !== 'coordinator' || me.scope !== 'speed') registry.update(me.id, { role: 'coordinator', scope: 'speed' })
      return { id: me.id, cwd: me.cwd ?? this.config.cwd }
    }
    const id = randomUUID()
    registry.ensure(id)
    registry.update(id, { cwd: this.config.cwd, provider: 'claude-code', title: JUDGES.speed.name, agentName: JUDGES.speed.name, judge: 'speed', role: 'coordinator', scope: 'speed' })
    return { id, cwd: this.config.cwd }
  }

  reviews(): SpeedReview[] {
    const acted = this.acted()
    const handled = this.handled()
    return this.judge.reviews().map((r) => ({ ...r, effect: null, acted: acted[r.id] ?? null, handled: handled[r.id] ?? {} }))
  }

  private handled(): Record<string, Record<number, Handled>> {
    return readJson(join(this.config.dir, 'handled.json'), {})
  }

  private sending = new Map<string, Promise<Handled>>()

  sendSuggestion(id: string, index: number, by: 'owner' | 'auto' = 'owner'): Promise<Handled> {
    return shared(this.sending, `${id}#${index}`, async () => {
      const review = this.judge.reviews().find((r) => r.id === id)
      const s = review?.suggestions[index]
      if (!review || !s) throw new Error('That suggestion is gone')
      const before = this.handled()[id]?.[index]
      if (before) return before
      const wrote = new Date(review.finishedAt ?? review.startedAt).toISOString().slice(0, 16).replace('T', ' ')
      const verdict = await checkOnDev(this.config.bin, this.config.cwd, s, review.finishedAt ?? review.startedAt)
      const at = new Date().toISOString()
      const h: Handled = verdict.done ? { state: 'done', at, evidence: verdict.evidence } : { state: 'sent', at }
      if (!verdict.done) await this.deliver(fromJudgeText(JUDGES.speed, by, wrote, briefOf(s)))
      const all = this.handled()
      all[id] = { ...all[id], [index]: h }
      mkdirSync(this.config.dir, { recursive: true })
      writeFileSync(join(this.config.dir, 'handled.json'), JSON.stringify(all, null, 2))
      return h
    })
  }

  async digest(ledger: SpeedLedger, calls: Map<string, Call[]>, previous: Parameters<typeof digest>[2] = null): Promise<string> {
    const text = digest(ledger, calls, previous)
    const ids = [...ledger.sessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, TRAJECTORIES).map((s) => s.id)
    try {
      return `${text}\n\n${await this.bottlenecks(ids)}`
    } catch (e) {
      return `${text}\n\nThe sessions' trajectories could not be read: ${(e as Error).message}`
    }
  }

  async start(trigger: 'manual' | 'auto' = 'manual'): Promise<SpeedReview> {
    const r = await this.judge.start(trigger, async () => {
      const { ledger, calls } = await this.ledgerReader.ledger()
      const previous = this.reviews().find((x) => x.state === 'done') ?? null
      return { prompt: judgePrompt(await this.digest(ledger, calls, previous && { review: previous, effect: effectOf(previous, ledger) })), cwd: this.config.cwd }
    })
    return { ...r, effect: null }
  }

  async tick(lastFinishedTurn: string | null): Promise<void> {
    await this.refresh()
    if (!this.migrated) {
      this.migrated = true
      const registry = new ChatRegistry(dirname(this.config.dir))
      const me = speedChat(registry)
      if (me && (me.role !== 'coordinator' || me.scope !== 'speed')) registry.update(me.id, { role: 'coordinator', scope: 'speed' })
    }
    await this.daily()
    if (this.loop.on()) {
      if (this.latest) await this.loop.tick(this.latest)
      return
    }
    const { auto, since, act } = this.settings()
    if (!auto) return
    const reviews = this.reviews()
    const newest = reviews[0]
    if (act && newest?.trigger === 'auto' && newest.state === 'done' && !newest.acted && !this.loop.owns(newest.id) && newest.suggestions[0] && this.actedToday() < ACTS_PER_DAY) {
      const s = newest.suggestions[0]
      writeFileSync(join(this.config.dir, 'acted.json'), JSON.stringify({ ...this.acted(), [newest.id]: { at: new Date().toISOString(), title: s.title } }, null, 2))
      await this.sendSuggestion(newest.id, 0, 'auto')
      return
    }
    if (!lastFinishedTurn || (since && lastFinishedTurn <= since) || reviews.some((r) => r.state === 'running') || (newest && newest.startedAt >= lastFinishedTurn)) return
    await this.start('auto')
  }
}
