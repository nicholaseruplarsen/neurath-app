import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { createReadStream, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { readFile, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { RANGE_MS, type SpeedRange } from '../shared/speed'
import type { SessionSummary } from '../shared/sessions'
import { bucketStarts, emptyRow, priceOf, usdOf, type LimitWindow, type SpendRow, type StatsBucket, type StatsView, type TokenRow } from '../shared/usage-stats'
import { parse } from './sessions/jsonl'
import { promptText, ranInNeurath } from './speed'
import { readableRequest } from '../shared/envelope'
import { bashLine, dayOf, newBashTally, topBash, type BashTally } from '../shared/bash-stats'

const SLOT_MS = 5 * 60_000
const HOUR_MS = 3600_000
const PROMPT_CHARS = 120
const KEPT_AFTER_MS = 300
const STATS_FRESH_MS = 30_000
const STATE_VERSION = 5
const IDLE_MS = 30 * 60_000

interface TurnRec {
  s: number
  e: number
  p: string
  o: number
  u: number
  c: number
}

interface State {
  offset: number
  cwd: string | null
  lastAt: number
  quiet: boolean
  bins: Record<string, TokenRow>
  tools: Record<string, Record<string, number>>
  words: Record<string, number>
  turns: TurnRec[]
  compactions: number[]
  msg: { id: string; key: string; row: TokenRow; turn: number; usd: number } | null
  bash: BashTally
}

const newState = (): State => ({ offset: 0, cwd: null, lastAt: 0, quiet: false, bins: {}, tools: {}, words: {}, turns: [], compactions: [], msg: null, bash: newBashTally() })

function feed(s: State, o: any, sub: boolean): void {
  if (!o) return
  if (!sub) bashLine(s.bash, o)
  if (o.isSidechain && !sub) return
  const at = o.timestamp ? Date.parse(o.timestamp) : NaN
  if (Number.isNaN(at)) return
  s.cwd ??= o.cwd ?? null
  const turn = s.turns.length - 1
  if (at - s.lastAt >= IDLE_MS) s.quiet = true
  if (turn >= 0 && !s.quiet) s.turns[turn].e = Math.max(s.turns[turn].e, at)
  s.lastAt = Math.max(s.lastAt, at)
  if (o.type === 'system' && o.subtype === 'compact_boundary') {
    s.compactions.push(at)
    return
  }
  if (o.type === 'user') {
    if (sub || o.isMeta || o.isCompactSummary) return
    const prompt = promptText(o.message?.content)
    if (prompt) s.quiet = false
    if (prompt) s.turns.push({ s: at, e: at, p: readableRequest(prompt).text.replace(/\s+/g, ' ').slice(0, PROMPT_CHARS), o: 0, u: 0, c: 0 })
    return
  }
  if (o.type !== 'assistant') return
  const m = o.message
  const blocks: any[] = Array.isArray(m?.content) ? m.content : []
  const hour = String(Math.floor(at / HOUR_MS))
  for (const b of blocks) {
    if (b?.type === 'tool_use' && typeof b.name === 'string') {
      const t = (s.tools[hour] ??= {})
      const name = b.name.replace(/^mcp__(?:claude_ai_)?/, '')
      t[name] = (t[name] ?? 0) + 1
      if (turn >= 0) s.turns[turn].c++
    } else if (b?.type === 'text' && !sub && typeof b.text === 'string') {
      const n = b.text.split(/\s+/).filter(Boolean).length
      if (n) s.words[hour] = (s.words[hour] ?? 0) + n
    }
  }
  const u = m?.usage
  const model: string = typeof m?.model === 'string' ? m.model : ''
  if (!u || !m.id || !model || model.startsWith('<')) return
  const w1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0
  const writes = u.cache_creation_input_tokens ?? 0
  const row: TokenRow = [u.input_tokens ?? 0, Math.max(0, writes - w1h), w1h, u.cache_read_input_tokens ?? 0, u.output_tokens ?? 0, u.output_tokens_details?.thinking_tokens ?? 0, 1]
  const key = `${Math.floor(at / SLOT_MS)}|${model}`
  const was = s.msg
  if (was && was.id === m.id) {
    const bin = s.bins[was.key]
    if (bin) for (let i = 0; i < bin.length; i++) bin[i] -= was.row[i]
    const t = s.turns[was.turn]
    if (t) {
      t.o -= was.row[4]
      t.u -= was.usd
    }
  }
  const bin = (s.bins[key] ??= emptyRow())
  for (let i = 0; i < bin.length; i++) bin[i] += row[i]
  const usd = usdOf(model, row)
  if (turn >= 0) {
    s.turns[turn].o += row[4]
    s.turns[turn].u += usd
  }
  s.msg = { id: m.id, key, row, turn, usd }
}

async function readOn(path: string, s: State, size: number, sub: boolean): Promise<void> {
  if (size <= s.offset) return
  const stream = createReadStream(path, { start: s.offset, end: size - 1, highWaterMark: 1 << 20 })
  let rest: Buffer = Buffer.alloc(0)
  let offset = s.offset
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    const buf: Buffer = rest.length ? Buffer.concat([rest, chunk]) : chunk
    let from = 0
    for (let nl = buf.indexOf(10, from); nl !== -1; nl = buf.indexOf(10, from)) {
      if (nl > from) feed(s, parse(buf.toString('utf8', from, nl)), sub)
      offset += nl + 1 - from
      from = nl + 1
    }
    rest = buf.subarray(from)
  }
  s.offset = offset
}

export interface StatsSources {
  sessions(): Promise<SessionSummary[]>
  remoteSessions(): Promise<SessionSummary[]>
  who(): Map<string, { agent: string | null; group: string | null }>
  merged(range: SpeedRange): Promise<number | null>
  limits(): { session: { utilization: number; resetsAt: string | null } | null; week: { utilization: number; resetsAt: string | null } | null; seenAt: string } | null
  coordBudget(): { daySpent: number; dayCap: number; monthSpent: number; monthCap: number; at: string | null } | null
  rented(): Promise<{ name: string; gpu: string; vendor: string; perHour: number }[]>
  repoDir: string
  dir: string
}

export interface StatsAnswer {
  view: StatsView | null
  reading: { done: number; total: number } | null
}

const execFileP = promisify(execFile)

export class UsageStats {
  private states = new Map<string, { size: number; mtimeMs: number; state: State }>()
  private loaded: Promise<void> | null = null
  private dirty = false
  private savedAt = 0
  private progress: { done: number; total: number } | null = null
  private checkout: string | null | undefined

  constructor(private sources: StatsSources) {}

  private get cacheFile() {
    return join(this.sources.dir, 'stats', 'sessions.json')
  }

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      try {
        const kept = JSON.parse(await readFile(this.cacheFile, 'utf8'))
        if (kept.version !== STATE_VERSION) return
        for (const [path, v] of Object.entries<any>(kept.sessions)) this.states.set(path, v)
      } catch {
      }
    })()
    return this.loaded
  }

  private async save(live: Set<string>): Promise<void> {
    if (!this.dirty || Date.now() - this.savedAt < 30_000) return
    this.dirty = false
    this.savedAt = Date.now()
    for (const path of this.states.keys()) if (!live.has(path)) this.states.delete(path)
    mkdirSync(dirname(this.cacheFile), { recursive: true })
    await writeFile(`${this.cacheFile}.tmp`, JSON.stringify({ version: STATE_VERSION, sessions: Object.fromEntries(this.states) }))
    await rename(`${this.cacheFile}.tmp`, this.cacheFile)
  }

  private async read(path: string, sub: boolean): Promise<State | null> {
    let st
    try {
      st = await stat(path)
    } catch {
      return null
    }
    let hit = this.states.get(path)
    if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.state
    if (!hit || st.size < hit.size) hit = { size: 0, mtimeMs: 0, state: newState() }
    await readOn(path, hit.state, st.size, sub)
    this.states.set(path, { size: st.size, mtimeMs: st.mtimeMs, state: hit.state })
    this.dirty = true
    return hit.state
  }

  private subagents(path: string): string[] {
    const dir = join(path.replace(/\.jsonl$/, ''), 'subagents')
    try {
      return readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => join(dir, f))
    } catch {
      return []
    }
  }

  private neurathCheckout(): string | null {
    if (this.checkout === undefined) {
      try {
        this.checkout = dirname(execFileSync('git', ['-C', this.sources.repoDir, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim())
      } catch {
        this.checkout = null
      }
    }
    return this.checkout
  }

  private lines = new Map<SpeedRange, { at: number; value: number | null; running?: boolean }>()

  private mergedLines(range: SpeedRange, since: number): number | null {
    const hit = this.lines.get(range)
    if (hit && (hit.running || Date.now() - hit.at < 5 * 60_000)) return hit.value
    this.lines.set(range, { at: hit?.at ?? 0, value: hit?.value ?? null, running: true })
    const args = ['-C', this.sources.repoDir, 'log', 'origin/dev', '--first-parent', '--shortstat', '--format=']
    if (since > 0) args.push(`--since=@${Math.floor(since / 1000)}`)
    execFileP('git', args, { encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024 }).then(
      ({ stdout }) => {
        let value = 0
        for (const m of stdout.matchAll(/(\d+) insertions?\(\+\)|(\d+) deletions?\(-\)/g)) value += Number(m[1] ?? m[2])
        this.lines.set(range, { at: Date.now(), value })
      },
      () => this.lines.set(range, { at: Date.now(), value: hit?.value ?? null })
    )
    return hit?.value ?? null
  }

  private building = new Map<SpeedRange, Promise<StatsView>>()
  private kept: Partial<Record<SpeedRange, StatsView>> | null = null
  private keptAt = 0

  private keptViews(): Partial<Record<SpeedRange, StatsView>> {
    if (!this.kept) {
      try {
        this.kept = JSON.parse(readFileSync(join(this.sources.dir, 'stats', 'views.json'), 'utf8'))
      } catch {
        this.kept = {}
      }
    }
    return this.kept!
  }

  private keep(range: SpeedRange, view: StatsView): void {
    const kept = this.keptViews()
    const first = !kept[range]
    kept[range] = view
    if (!first && Date.now() - this.keptAt < 30_000) return
    this.keptAt = Date.now()
    const file = join(this.sources.dir, 'stats', 'views.json')
    mkdirSync(dirname(file), { recursive: true })
    writeFile(`${file}.tmp`, JSON.stringify(kept))
      .then(() => rename(`${file}.tmp`, file))
      .catch((e) => console.error('stats views:', e))
  }

  private builtAt = new Map<SpeedRange, number>()

  async view(range: SpeedRange = '7d'): Promise<StatsAnswer> {
    const built = this.keptViews()[range]
    if (built && Date.now() - (this.builtAt.get(range) ?? 0) < STATS_FRESH_MS) return { view: built, reading: null }
    let p = this.building.get(range)
    if (!p) {
      p = this.build(range).finally(() => this.building.delete(range))
      this.building.set(range, p)
      p.then((v) => {
        this.builtAt.set(range, Date.now())
        this.keep(range, v)
      }).catch((e) => console.error('stats:', e))
    }
    const quick = await Promise.race([p, new Promise<null>((done) => setTimeout(() => done(null), built ? 0 : KEPT_AFTER_MS))])
    if (quick) return { view: quick, reading: null }
    const kept = this.keptViews()[range]
    return kept ? { view: { ...kept, stale: true }, reading: null } : { view: null, reading: this.progress ?? { done: 0, total: 0 } }
  }

  private async build(range: SpeedRange): Promise<StatsView> {
    const now = Date.now()
    const length = RANGE_MS[range]
    const since = length === null ? 0 : now - length
    const [all] = await Promise.all([this.sources.sessions(), this.load()])
    const claude = all.filter((s) => s.provider === 'claude-code')
    const recent = claude.filter((s) => Date.parse(s.updatedAt) >= since)
    const who = this.sources.who()
    const checkout = this.neurathCheckout()
    const slot0 = Math.floor(since / SLOT_MS)

    const tokens = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, thinking: 0, calls: 0 }
    let usd = 0
    const byKind = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }
    let subUsd = 0
    let unpriced = 0
    const byModel = new Map<string, SpendRow>()
    const byAgent = new Map<string, SpendRow>()
    const byGroup = new Map<string, SpendRow>()
    const byTask = new Map<string, SpendRow>()
    const chats: SpendRow[] = []
    const tools = new Map<string, number>()
    const leaders = new Map<string, { name: string; output: number; turns: number; toolCalls: number; words: number; usd: number }>()
    const bucketOf = (t: number) => {
      let lo = 0
      let hi = starts.length - 1
      if (t < starts[0]) return -1
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (starts[mid] <= t) lo = mid
        else hi = mid - 1
      }
      return lo
    }
    const heat = Array.from({ length: 7 }, () => Array<number>(24).fill(0))
    const intervals: [number, number][] = []
    const longest: StatsView['activity']['longest'] = []
    let turns = 0
    let toolCalls = 0
    let compactions = 0
    let words = 0
    let neurathUsd = 0
    let neurathOut = 0
    const add = (map: Map<string, SpendRow>, key: string, name: string, d: { usd: number; output: number; turns: number }, extra?: Partial<SpendRow>) => {
      const r = map.get(key) ?? { key, name, usd: 0, output: 0, turns: 0, sessions: 0, ...extra }
      r.usd += d.usd
      r.output += d.output
      r.turns += d.turns
      r.sessions++
      map.set(key, r)
    }

    const fresh = new Set(recent.filter((s) => !this.states.has(s.path)).map((s) => s.path))
    this.progress = fresh.size > 20 ? { done: 0, total: fresh.size } : null
    const read: { s: SessionSummary; main: State; logs: [State, boolean][] }[] = []
    for (const s of recent) {
      const main = await this.read(s.path, false)
      if (this.progress && fresh.has(s.path)) this.progress.done++
      if (!main) continue
      const logs: [State, boolean][] = [[main, false]]
      for (const p of this.subagents(s.path)) {
        const st = await this.read(p, true)
        if (st) logs.push([st, true])
      }
      read.push({ s, main, logs })
    }
    const localIds = new Set(claude.map((s) => s.id))
    const remote = (await this.sources.remoteSessions().catch(() => [])).filter((s) => s.provider === 'claude-code' && !localIds.has(s.id) && Date.parse(s.updatedAt) >= since)
    const remoteBash: BashTally[] = []
    for (const s of remote) {
      const st = await this.read(s.path, false)
      if (st) remoteBash.push(st.bash)
    }
    this.progress = null
    const fromDay = length === null ? '' : dayOf(since)
    const bash = { ...topBash([...read.map((r) => r.main.bash), ...remoteBash], fromDay, 25), devbox: topBash(remoteBash, fromDay, 0).calls }
    let first = now
    if (length === null) for (const { logs } of read) for (const [st] of logs) for (const key of Object.keys(st.bins)) first = Math.min(first, Number(key.slice(0, key.indexOf('|'))) * SLOT_MS)
    const starts = bucketStarts(range, length === null ? first : since, now)
    const buckets: StatsBucket[] = starts.map((start) => ({ start, usd: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, turns: 0, hitRate: null }))
    for (const { s, main, logs } of read) {
      const cwd = main.cwd ?? s.cwd
      const w = who.get(s.id)
      const agent = w?.agent ?? (s.title.trim().slice(0, 48) || s.id.slice(0, 8))
      const group = w?.group ?? (ranInNeurath(cwd, checkout) ? 'Neurath (other)' : cwd ? basename(cwd) : 'Unknown')
      const task = cwd?.match(/(?:tasks\.noindex|-tasks)\/([^/]+)/)?.[1] ?? null
      let sUsd = 0
      let sOut = 0
      let sModel: string | null = null
      let sModelUsd = -1
      const perModel = new Map<string, number>()
      for (const [st, sub] of logs) {
        for (const [key, row] of Object.entries(st.bins)) {
          const bar = key.indexOf('|')
          const slot = Number(key.slice(0, bar))
          if (slot < slot0) continue
          const model = key.slice(bar + 1)
          const t = slot * SLOT_MS
          const cost = usdOf(model, row)
          const price = priceOf(model)
          if (!price) unpriced += row[0] + row[1] + row[2] + row[3] + row[4]
          else {
            byKind.input += (row[0] * price.input) / 1e6
            byKind.cacheWrite += ((row[1] * 1.25 + row[2] * 2) * price.input) / 1e6
            byKind.cacheRead += (row[3] * price.cacheRead) / 1e6
            byKind.output += (row[4] * price.output) / 1e6
          }
          tokens.input += row[0]
          tokens.cacheWrite += row[1] + row[2]
          tokens.cacheRead += row[3]
          tokens.output += row[4]
          tokens.thinking += row[5]
          tokens.calls += row[6]
          usd += cost
          if (sub) subUsd += cost
          sUsd += cost
          sOut += row[4]
          perModel.set(model, (perModel.get(model) ?? 0) + cost)
          const m = byModel.get(model) ?? { key: model, name: model.replace(/^claude-/, ''), usd: 0, output: 0, turns: 0, sessions: 0 }
          m.usd += cost
          m.output += row[4]
          byModel.set(model, m)
          const b = bucketOf(t)
          if (b >= 0) {
            const x = buckets[b]
            x.usd += cost
            x.input += row[0]
            x.cacheWrite += row[1] + row[2]
            x.cacheRead += row[3]
            x.output += row[4]
          }
          const d = new Date(t)
          heat[(d.getDay() + 6) % 7][d.getHours()] += row[4]
        }
        for (const [hour, byName] of Object.entries(st.tools)) {
          if (Number(hour) * HOUR_MS + HOUR_MS <= since) continue
          for (const [name, n] of Object.entries(byName)) {
            tools.set(name, (tools.get(name) ?? 0) + n)
            toolCalls += n
          }
        }
        compactions += st.compactions.filter((t) => t >= since).length
      }
      for (const [m, c] of perModel) if (c > sModelUsd) [sModel, sModelUsd] = [m, c]
      let sWords = 0
      for (const [hour, n] of Object.entries(main.words)) if (Number(hour) * HOUR_MS + HOUR_MS > since) sWords += n
      words += sWords
      let sTurns = 0
      let sCalls = 0
      for (const t of main.turns) {
        if (t.e < since) continue
        sTurns++
        sCalls += t.c
        intervals.push([Math.max(t.s, since), Math.max(t.e, t.s)])
        if (t.s >= since) {
          const b = bucketOf(t.s)
          if (b >= 0) buckets[b].turns++
        }
        longest.push({ sessionId: s.id, agent, prompt: t.p, startedAt: new Date(t.s).toISOString(), ms: t.e - t.s, usd: t.u })
      }
      if (longest.length > 64) longest.sort((a, b) => b.ms - a.ms).splice(16)
      turns += sTurns
      if (!sUsd && !sTurns) continue
      const d = { usd: sUsd, output: sOut, turns: sTurns }
      add(byAgent, agent, agent, d)
      add(byGroup, group, group, d)
      if (task) add(byTask, task, task, d)
      chats.push({ key: s.id, name: s.title || s.id.slice(0, 8), usd: sUsd, output: sOut, turns: sTurns, sessions: 1, sessionId: s.id, model: sModel })
      const l = leaders.get(agent) ?? { name: agent, output: 0, turns: 0, toolCalls: 0, words: 0, usd: 0 }
      l.output += sOut
      l.turns += sTurns
      l.toolCalls += sCalls
      l.words += sWords
      l.usd += sUsd
      leaders.set(agent, l)
      if (ranInNeurath(cwd, checkout)) {
        neurathUsd += sUsd
        neurathOut += sOut
      }
    }
    for (const b of buckets) b.hitRate = b.cacheRead + b.input + b.cacheWrite ? b.cacheRead / (b.cacheRead + b.input + b.cacheWrite) : null
    await this.save(new Set(claude.flatMap((s) => [s.path, ...this.subagents(s.path)]))).catch((e) => console.error('stats cache:', e))

    const events = intervals.flatMap(([a, b]): [number, number][] => [[a, 1], [b, -1]]).sort((x, y) => x[0] - y[0] || x[1] - y[1])
    let open = 0
    let peak = 0
    let busy = 0
    let weighted = 0
    for (let i = 0; i < events.length; i++) {
      open += events[i][1]
      peak = Math.max(peak, open)
      const next = events[i + 1]?.[0]
      if (next !== undefined && open > 0) {
        busy += next - events[i][0]
        weighted += open * (next - events[i][0])
      }
    }

    const from = length === null ? first : since
    const hours = Math.max(1 / 60, (now - from) / HOUR_MS)
    const sorted = (m: Map<string, SpendRow>, n: number) => [...m.values()].sort((a, b) => b.usd - a.usd).slice(0, n)
    const lines = this.mergedLines(range, length === null ? 0 : since)
    const merged = await this.sources.merged(range).catch(() => null)
    const [rented, rentedError] = await Promise.race([
      this.sources.rented().then(
        (r) => [r, null] as const,
        (e: Error) => [null, e.message] as const
      ),
      new Promise<readonly [null, string]>((done) => setTimeout(() => done([null, 'the Compute board didn’t answer in time']), 2000))
    ])
    const fed = tokens.input + tokens.cacheWrite + tokens.cacheRead
    return {
      range,
      since: new Date(from).toISOString(),
      sessions: chats.length,
      agents: byAgent.size,
      tokens,
      hitRate: fed ? tokens.cacheRead / fed : null,
      buckets,
      cost: {
        usd,
        subagentUsd: subUsd,
        byKind,
        unpricedTokens: unpriced,
        perHour: usd / hours,
        perDay: (usd / hours) * 24,
        month: (usd / hours) * 24 * 30,
        byModel: sorted(byModel, 8),
        byAgent: sorted(byAgent, 12),
        byGroup: sorted(byGroup, 10),
        byTask: sorted(byTask, 10),
        chats: [...chats].sort((a, b) => b.usd - a.usd).slice(0, 10),
        perMerged: merged === null ? null : { merged, usd: neurathUsd, output: neurathOut, lines }
      },
      limits: limitsView(this.sources.limits(), now),
      activity: {
        turns,
        toolCalls,
        byTool: [...tools].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 14),
        peakAtOnce: peak,
        avgAtOnce: busy ? weighted / busy : 0,
        heat,
        longest: longest.sort((a, b) => b.ms - a.ms).slice(0, 8),
        compactions,
        words
      },
      leaders: [...leaders.values()].sort((a, b) => b.output - a.output).slice(0, 10),
      bash,
      real: { coord: this.sources.coordBudget(), rented, rentedError }
    }
  }
}

const WINDOW_MS = { session: 5 * HOUR_MS, week: 7 * 24 * HOUR_MS }

function limitsView(l: ReturnType<StatsSources['limits']>, now: number): StatsView['limits'] {
  if (!l) return null
  const one = (w: { utilization: number; resetsAt: string | null } | null, len: number): LimitWindow | null => {
    if (!w) return null
    const reset = w.resetsAt ? Date.parse(w.resetsAt) : NaN
    if (!Number.isNaN(reset) && reset <= now) return { used: 0, resetsAt: null, projected: null, perHour: null }
    const elapsed = Number.isNaN(reset) ? 0 : len - (reset - now)
    const ok = elapsed > len * 0.05
    return { used: w.utilization, resetsAt: w.resetsAt, perHour: ok ? w.utilization / (elapsed / HOUR_MS) : null, projected: ok ? (w.utilization * len) / elapsed : null }
  }
  return { session: one(l.session, WINDOW_MS.session), week: one(l.week, WINDOW_MS.week), seenAt: l.seenAt }
}

