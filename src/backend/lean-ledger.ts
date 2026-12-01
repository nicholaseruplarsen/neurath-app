import { createReadStream } from 'node:fs'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { SessionSummary } from '../shared/sessions'
import { parse } from './sessions/jsonl'
import { bashLine, newBashTally, newReadChain, readStep, type BashTally, type ReadChain } from '../shared/bash-stats'

export type ChatKind = 'task' | 'coordinator' | 'orchestrator' | 'other'

export interface ChatTokens {
  id: string
  title: string
  kind: ChatKind
  host: 'mac' | 'devbox'
  startedAt: string
  endedAt: string
  calls: number
  peak: number
  read: number
  output: number
  toolCalls: number
  callsBeforeEdit: number | null
  c2pReads: number
  c2pBytes: number
  imageReads: number
  imageBytes: number
  imageRepeats: number
  repeatReads: number
  edits: number
  ships: number
  prs: { number: number; at: string }[]
  files: Record<string, number>
  bash: BashTally
  reads: Omit<ReadChain, 'prev'>
}

export const shipping = (c: ChatTokens) => c.kind === 'task' && c.ships > 0 && c.edits > 0

interface State {
  offset: number
  first: number
  last: number
  usage: Record<string, [number, number]>
  pending: Record<string, { k: 'c2p' | 'img' | 'file'; path: string }>
  files: Record<string, number>
  images: Record<string, number>
  toolCalls: number
  callsBeforeEdit: number | null
  c2pReads: number
  c2pBytes: number
  imageReads: number
  imageBytes: number
  edits: number
  ships: number
  prs: Record<string, number>
  bash: BashTally
  chain: ReadChain
}

const fresh = (): State => ({ offset: 0, first: 0, last: 0, usage: {}, pending: {}, files: {}, images: {}, toolCalls: 0, callsBeforeEdit: null, c2pReads: 0, c2pBytes: 0, imageReads: 0, imageBytes: 0, edits: 0, ships: 0, prs: {}, bash: newBashTally(), chain: newReadChain() })

const IMAGE = /\.(png|jpe?g|gif|webp)$/i
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const SHIP = /\bnpm run ship\b|\bscripts\/ship\.mjs\b/
const SHIPPED = /^Shipped PR #(\d+)\b/gm

export const repoPath = (p: string) => p.replace(/^.*?\/(?:tasks\.noindex|[^/]+-tasks(?:\.noindex)?)\/[^/]+\//, '')

const textOf = (b: any): string =>
  typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((c: any) => (c?.type === 'text' && typeof c.text === 'string' ? c.text : '')).join('\n') : ''
const imageBytes = (b: any): number =>
  Array.isArray(b.content) ? b.content.reduce((n: number, c: any) => n + (c?.type === 'image' && typeof c.source?.data === 'string' ? Math.round((c.source.data.length * 3) / 4) : 0), 0) : 0

function feed(s: State, o: any): void {
  if (!o || o.isSidechain) return
  const at = o.timestamp ? Date.parse(o.timestamp) : NaN
  if (Number.isNaN(at)) return
  s.first ||= at
  s.last = Math.max(s.last, at)
  bashLine(s.bash, o)
  const content = o.message?.content
  if (o.type === 'assistant') {
    const m = o.message
    const u = m?.usage
    if (u && m.id) {
      const ctx = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)
      const had = s.usage[m.id]
      s.usage[m.id] = [Math.max(had?.[0] ?? 0, ctx), Math.max(had?.[1] ?? 0, u.output_tokens ?? 0)]
    }
    if (!Array.isArray(content)) return
    for (const b of content) {
      if (b?.type !== 'tool_use' || !b.id) continue
      s.toolCalls++
      s.chain = readStep(s.chain, b.name, b.input)
      if (EDITS.has(b.name)) {
        s.edits++
        if (s.callsBeforeEdit === null) s.callsBeforeEdit = s.toolCalls - 1
      }
      if (b.name === 'Bash' && SHIP.test(String(b.input?.command ?? ''))) s.ships++
      const path = b.name === 'Read' && typeof b.input?.file_path === 'string' ? b.input.file_path : null
      if (!path) continue
      const k = /\/\.c2p\//.test(path) ? 'c2p' : IMAGE.test(path) ? 'img' : 'file'
      s.pending[b.id] = { k, path }
      if (k === 'img') {
        s.imageReads++
        s.images[path] = (s.images[path] ?? 0) + 1
      } else {
        if (k === 'c2p') s.c2pReads++
        const f = k === 'c2p' ? path.replace(/^.*\/\.c2p\//, '.c2p/') : repoPath(path)
        s.files[f] = (s.files[f] ?? 0) + 1
      }
    }
    return
  }
  if (o.type !== 'user' || !Array.isArray(content)) return
  for (const b of content) {
    if (b?.type !== 'tool_result') continue
    const text = textOf(b)
    for (const m of text.matchAll(SHIPPED)) s.prs[m[1]] ??= at
    const p = s.pending[b.tool_use_id]
    if (!p) continue
    delete s.pending[b.tool_use_id]
    if (p.k === 'c2p') s.c2pBytes += text.length
    else if (p.k === 'img') s.imageBytes += imageBytes(b)
  }
}

async function readOn(path: string, s: State, size: number): Promise<void> {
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

const VERSION = 2

export interface LeanSources {
  sessions(): Promise<SessionSummary[]>
  remoteSessions(): Promise<SessionSummary[]>
  kindOf(id: string): { kind: ChatKind; title: string | null } | null
  cacheFile: string
}

export class LeanLedgerReader {
  private states = new Map<string, { size: number; mtimeMs: number; state: State }>()
  private loaded: Promise<void> | null = null

  constructor(private sources: LeanSources) {}

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      try {
        const kept = JSON.parse(await readFile(this.sources.cacheFile, 'utf8'))
        if (kept.version === VERSION) for (const [p, v] of Object.entries<any>(kept.sessions)) this.states.set(p, v)
      } catch {
      }
    })()
    return this.loaded
  }

  private async read(path: string): Promise<State> {
    const st = await stat(path)
    let hit = this.states.get(path)
    if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.state
    if (!hit || st.size < hit.size) hit = { size: 0, mtimeMs: 0, state: fresh() }
    await readOn(path, hit.state, st.size)
    this.states.set(path, { size: st.size, mtimeMs: st.mtimeMs, state: hit.state })
    return hit.state
  }

  async chats(sinceMs: number): Promise<ChatTokens[]> {
    await this.load()
    const [local, remote] = await Promise.all([this.sources.sessions().catch(() => []), this.sources.remoteSessions().catch(() => [])])
    const by = new Map<string, { s: SessionSummary; host: 'mac' | 'devbox' }>()
    for (const [list, host] of [[local, 'mac'], [remote, 'devbox']] as const)
      for (const s of list) {
        if (s.provider !== 'claude-code' || Date.parse(s.updatedAt) < sinceMs) continue
        const had = by.get(s.id)
        if (!had || s.sizeBytes > had.s.sizeBytes) by.set(s.id, { s, host })
      }
    const out: ChatTokens[] = []
    for (const { s, host } of by.values()) {
      const k = this.sources.kindOf(s.id)
      if (!k) continue
      const st = await this.read(s.path).catch(() => null)
      if (!st || !st.first) continue
      const usage = Object.values(st.usage)
      out.push({
        id: s.id,
        title: k.title ?? s.title,
        kind: k.kind,
        host,
        startedAt: new Date(st.first).toISOString(),
        endedAt: new Date(st.last).toISOString(),
        calls: usage.length,
        peak: usage.reduce((m, u) => Math.max(m, u[0]), 0),
        read: usage.reduce((n, u) => n + u[0], 0),
        output: usage.reduce((n, u) => n + u[1], 0),
        toolCalls: st.toolCalls,
        callsBeforeEdit: st.callsBeforeEdit,
        c2pReads: st.c2pReads,
        c2pBytes: st.c2pBytes,
        imageReads: st.imageReads,
        imageBytes: st.imageBytes,
        imageRepeats: Object.values(st.images).reduce((n, c) => n + c - 1, 0),
        repeatReads: Object.values(st.files).reduce((n, c) => n + c - 1, 0),
        edits: st.edits,
        ships: st.ships,
        prs: Object.entries(st.prs).map(([n, at]) => ({ number: Number(n), at: new Date(at).toISOString() })),
        files: st.files,
        bash: st.bash,
        reads: { readOnly: st.chain.readOnly, chained: st.chain.chained, sed: st.chain.sed, sedAfterGrep: st.chain.sedAfterGrep }
      })
    }
    const live = new Set([...by.values()].map((x) => x.s.path))
    for (const p of this.states.keys()) if (!live.has(p)) this.states.delete(p)
    await mkdir(dirname(this.sources.cacheFile), { recursive: true })
    await writeFile(`${this.sources.cacheFile}.tmp`, JSON.stringify({ version: VERSION, sessions: Object.fromEntries(this.states) }))
    await rename(`${this.sources.cacheFile}.tmp`, this.sources.cacheFile)
    return out.sort((a, b) => a.startedAt.localeCompare(b.startedAt))
  }
}
