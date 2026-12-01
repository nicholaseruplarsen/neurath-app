import { createReadStream, mkdirSync, readdirSync } from 'node:fs'
import { readFile, rename, stat, writeFile } from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { tierOf } from '../shared/control'
import type { AgentUse, CallRec, MethodUse, SlowCall, ToolChatKind, ToolHost, ToolRow, ToolsView, UseCounts } from '../shared/tool-stats'

const PREFIX = 'mcp__neurath__'
const VERSION = 1
const GIVE_UP_MS = 6 * 3600_000
const KEPT_AFTER_MS = 300
const DAY_MS = 86_400_000

interface FileState {
  size: number
  mtimeMs: number
  offset: number
  pending: Record<string, [string, string, number]>
  calls: CallRec[]
}

function feed(s: FileState, line: string, session: string): void {
  const hasUse = line.includes(PREFIX)
  const pendingIds = Object.keys(s.pending)
  if (!hasUse && !(pendingIds.length && line.includes('"tool_result"') && pendingIds.some((id) => line.includes(id)))) return
  let o: any
  try {
    o = JSON.parse(line)
  } catch {
    return
  }
  const at = o?.timestamp ? Date.parse(o.timestamp) : NaN
  if (Number.isNaN(at)) return
  const blocks: any[] = Array.isArray(o.message?.content) ? o.message.content : []
  for (const b of blocks) {
    if (o.type === 'assistant' && b?.type === 'tool_use' && typeof b.name === 'string' && b.name.startsWith(PREFIX) && typeof b.id === 'string') {
      if (s.pending[b.id] || s.calls.some((c) => c[0] === b.id)) continue
      const tool = b.name.slice(PREFIX.length)
      const method = tool === 'app_call' && typeof b.input?.method === 'string' ? b.input.method : ''
      s.pending[b.id] = [tool, method, at]
    } else if (o.type === 'user' && b?.type === 'tool_result' && typeof b.tool_use_id === 'string') {
      const p = s.pending[b.tool_use_id]
      if (!p) continue
      delete s.pending[b.tool_use_id]
      s.calls.push([b.tool_use_id, p[0], p[1], p[2], Math.max(0, at - p[2]), b.is_error ? 0 : 1, session])
    }
  }
}

async function readOn(path: string, s: FileState, size: number): Promise<void> {
  const session = basename(path, '.jsonl')
  if (size > s.offset) await readLines(path, s, size, session)
  const now = Date.now()
  for (const [id, p] of Object.entries(s.pending))
    if (now - p[2] > GIVE_UP_MS) {
      delete s.pending[id]
      s.calls.push([id, p[0], p[1], p[2], -1, -1, session])
    }
}

async function readLines(path: string, s: FileState, size: number, session: string): Promise<void> {
  const stream = createReadStream(path, { start: s.offset, end: size - 1, highWaterMark: 1 << 20 })
  let rest: Buffer = Buffer.alloc(0)
  let offset = s.offset
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    const buf: Buffer = rest.length ? Buffer.concat([rest, chunk]) : chunk
    let from = 0
    for (let nl = buf.indexOf(10, from); nl !== -1; nl = buf.indexOf(10, from)) {
      if (nl > from) feed(s, buf.toString('utf8', from, nl), session)
      offset += nl + 1 - from
      from = nl + 1
    }
    rest = buf.subarray(from)
  }
  s.offset = offset
}

export class ToolIndex {
  private states = new Map<string, FileState>()
  private loaded: Promise<void> | null = null
  private dirty = false
  private savedAt = 0
  private reading: Promise<void> | null = null
  progress: { done: number; total: number } | null = null
  files = 0

  constructor(private dir: string, private root = join(homedir(), '.claude', 'projects')) {}

  private get file() {
    return join(this.dir, 'tool-stats', 'index.json')
  }

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      try {
        const kept = JSON.parse(await readFile(this.file, 'utf8'))
        if (kept.version === VERSION) for (const [p, v] of Object.entries<FileState>(kept.files)) this.states.set(p, v)
      } catch {
      }
    })()
    return this.loaded
  }

  private async save(): Promise<void> {
    if (!this.dirty || Date.now() - this.savedAt < 30_000) return
    this.dirty = false
    this.savedAt = Date.now()
    mkdirSync(dirname(this.file), { recursive: true })
    await writeFile(`${this.file}.tmp`, JSON.stringify({ version: VERSION, files: Object.fromEntries(this.states) }))
    await rename(`${this.file}.tmp`, this.file)
  }

  private logs(): string[] {
    const out: string[] = []
    let dirs: string[] = []
    try {
      dirs = readdirSync(this.root)
    } catch {
      return out
    }
    for (const d of dirs) {
      try {
        for (const f of readdirSync(join(this.root, d))) if (f.endsWith('.jsonl')) out.push(join(this.root, d, f))
      } catch {
      }
    }
    return out
  }

  refresh(): Promise<void> {
    this.reading ??= (async () => {
      await this.load()
      const paths = this.logs()
      this.files = paths.length
      const live = new Set(paths)
      for (const p of this.states.keys()) if (!live.has(p)) this.states.delete(p)
      const first = paths.filter((p) => !this.states.has(p)).length > 20
      if (first) this.progress = { done: 0, total: paths.length }
      for (const p of paths) {
        let st
        try {
          st = await stat(p)
        } catch {
          continue
        }
        let s = this.states.get(p)
        if (!s || st.size < s.size) s = { size: 0, mtimeMs: 0, offset: 0, pending: {}, calls: [] }
        if (s.size !== st.size || s.mtimeMs !== st.mtimeMs || Object.keys(s.pending).length) {
          await readOn(p, s, st.size)
          s.size = st.size
          s.mtimeMs = st.mtimeMs
          this.states.set(p, s)
          this.dirty = true
        }
        if (this.progress) this.progress.done++
      }
      this.progress = null
      await this.save().catch((e) => console.error('tool stats:', e))
    })().finally(() => {
      this.reading = null
    })
    return this.reading
  }

  calls(): CallRec[] {
    const seen = new Set<string>()
    const out: CallRec[] = []
    for (const s of this.states.values())
      for (const c of [...s.calls, ...Object.entries(s.pending).map(([id, p]): CallRec => [id, p[0], p[1], p[2], -1, -1, '?'])])
        if (!seen.has(c[0])) {
          seen.add(c[0])
          out.push(c)
        }
    return out
  }
}

export interface ToolSources {
  catalog(): { kind: ToolChatKind; tools: { name: string; description: string }[] }[]
  names(): Record<string, string>
  remote(): Promise<{ name: string; calls: CallRec[]; files: number; names: Record<string, string> } | null>
}

const pct = (sorted: number[], p: number): number | null => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p + 0.5))] : null)

function counts(calls: CallRec[], dayStart: number, weekStart: number): UseCounts {
  const ms = calls.filter((c) => c[5] !== -1).map((c) => c[4]).sort((a, b) => a - b)
  let lastAt: number | null = null
  for (const c of calls) if (lastAt === null || c[3] > lastAt) lastAt = c[3]
  return {
    today: calls.filter((c) => c[3] >= dayStart).length,
    week: calls.filter((c) => c[3] >= weekStart).length,
    total: calls.length,
    errors: calls.filter((c) => c[5] === 0).length,
    unanswered: calls.filter((c) => c[5] === -1).length,
    p50: pct(ms, 0.5),
    p95: pct(ms, 0.95),
    lastAt
  }
}

function group<K>(calls: CallRec[], key: (c: CallRec) => K): Map<K, CallRec[]> {
  const m = new Map<K, CallRec[]>()
  for (const c of calls) {
    const list = m.get(key(c))
    if (list) list.push(c)
    else m.set(key(c), [c])
  }
  return m
}

export class ToolStats {
  readonly index: ToolIndex
  private remote: { at: number; value: Awaited<ReturnType<ToolSources['remote']>>; error: string | null } | null = null
  private remoteBusy: Promise<void> | null = null
  private kept: ToolsView | null | undefined

  constructor(private dir: string, private sources: ToolSources) {
    this.index = new ToolIndex(dir)
  }

  private fetchRemote(): void {
    if (this.remoteBusy || (this.remote && Date.now() - this.remote.at < 60_000)) return
    this.remoteBusy = this.sources.remote().then(
      (value) => {
        this.remote = { at: Date.now(), value, error: null }
      },
      (e: Error) => {
        this.remote = { at: Date.now(), value: this.remote?.value ?? null, error: /No method|Unknown (backend )?method|no handler/i.test(e.message) ? 'its backend predates the Tools screen (npm run away -- deploy)' : e.message }
      }
    ).finally(() => {
      this.remoteBusy = null
    })
  }

  async view(): Promise<ToolsView> {
    this.fetchRemote()
    const p = this.index.refresh().then(() => this.build())
    const quick = await Promise.race([p, new Promise<null>((done) => setTimeout(() => done(null), KEPT_AFTER_MS))])
    if (quick) {
      this.keep(quick)
      return quick
    }
    p.then((v) => this.keep(v)).catch((e) => console.error('tool stats:', e))
    const kept = await this.keptView()
    return kept ? { ...kept, reading: this.index.progress } : { ...this.build(), reading: this.index.progress ?? { done: 0, total: 0 } }
  }

  private async keptView(): Promise<ToolsView | null> {
    if (this.kept === undefined) {
      try {
        this.kept = JSON.parse(await readFile(join(this.dir, 'tool-stats', 'view.json'), 'utf8'))
      } catch {
        this.kept = null
      }
    }
    return this.kept ?? null
  }

  private keptAt = 0
  private keep(v: ToolsView): void {
    this.kept = v
    if (Date.now() - this.keptAt < 60_000) return
    this.keptAt = Date.now()
    const file = join(this.dir, 'tool-stats', 'view.json')
    mkdirSync(dirname(file), { recursive: true })
    writeFile(`${file}.tmp`, JSON.stringify(v))
      .then(() => rename(`${file}.tmp`, file))
      .catch((e) => console.error('tool stats view:', e))
  }

  build(): ToolsView {
    const now = Date.now()
    const day = new Date(now)
    day.setHours(0, 0, 0, 0)
    const dayStart = day.getTime()
    const weekStart = now - 7 * DAY_MS
    const here = this.index.calls()
    const r = this.remote?.value ?? null
    const seen = new Set(here.map((c) => c[0]))
    const calls = [...here, ...(r?.calls ?? []).filter((c) => !seen.has(c[0]))]
    const names = { ...(r?.names ?? {}), ...this.sources.names() }
    const who = (session: string) => names[session] ?? (session === '?' ? 'unknown' : `session ${session.slice(0, 8)}`)

    const tools = new Map<string, { description: string; kinds: ToolChatKind[] }>()
    for (const { kind, tools: list } of this.sources.catalog())
      for (const t of list) {
        const e = tools.get(t.name) ?? { description: t.description, kinds: [] }
        if (!e.kinds.includes(kind)) e.kinds.push(kind)
        tools.set(t.name, e)
      }
    const byTool = group(calls, (c) => c[1])
    for (const name of byTool.keys()) if (!tools.has(name)) tools.set(name, { description: 'No chat kind lists this tool any more; its calls are from before it was removed or renamed.', kinds: [] })

    const rows: ToolRow[] = [...tools].map(([name, t]) => {
      const mine = byTool.get(name) ?? []
      const agents: AgentUse[] = [...group(mine, (c) => c[6])].map(([session, list]) => ({ agent: who(session), session, ...counts(list, dayStart, weekStart) })).sort((a, b) => b.total - a.total)
      const methods: MethodUse[] =
        name === 'app_call'
          ? [...group(mine, (c) => c[2] || '(none)')].map(([method, list]) => ({ method, tier: tierOf(method, []), ...counts(list, dayStart, weekStart) })).sort((a, b) => b.total - a.total)
          : []
      const slowest: SlowCall[] = mine
        .filter((c) => c[4] >= 0)
        .sort((a, b) => b[4] - a[4])
        .slice(0, 8)
        .map((c) => ({ at: c[3], ms: c[4], agent: who(c[6]), session: c[6], method: c[2], error: c[5] === 0 }))
      return { name, description: t.description, kinds: t.kinds, agents, methods, slowest, ...counts(mine, dayStart, weekStart) }
    })
    const localName = process.platform === 'darwin' ? 'Mac' : hostname()
    const hosts: ToolHost[] = [{ name: localName, files: this.index.files, calls: here.length, error: null }]
    if (r || this.remote?.error) hosts.push({ name: r?.name ?? 'away backend', files: r?.files ?? 0, calls: r?.calls.length ?? 0, error: this.remote?.error ?? null })
    return { at: now, tools: rows, hosts, reading: null }
  }
}
