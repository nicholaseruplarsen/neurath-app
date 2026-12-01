import { open, readdir, readFile, stat } from 'node:fs/promises'
import { logRead } from './gate'
import { join } from 'node:path'
import { initialMachine, isFinal, transition, type AgentEvent, type AgentKind, type AgentMachine, type ToolCall } from '../shared/agent-machine'
import type { ActiveSubagent, AgentGraph, AgentRole, GraphEdge, GraphNode } from '../shared/graph'
import type { Provider, SessionSummary, SessionTranscript } from '../shared/sessions'
import { claudeToolView, codexToolView } from '../shared/tools'
import type { SessionCatalog } from './sessions'
import { isPlumbing, readClaude, shellQuote, textOf } from './sessions/claude'
import { parse } from './sessions/jsonl'
import { present, type FullTranscript } from './sessions/present'

const CHUNK = 1 << 20
const META_GRACE_MS = 10_000
const CODEX_EVERY_MS = 10_000
const KEPT_SESSIONS = 48
const ACTIVE_WINDOW_MS = 60 * 60_000
const WORKING: GraphNode['state'][] = ['spawning', 'running', 'tool', 'waiting']

interface Cursor {
  offset: number
  size: number
  mtimeMs: number
  ino: number
  lastAt: string | null
}

const cursor = (): Cursor => ({ offset: 0, size: -1, mtimeMs: -1, ino: 0, lastAt: null })

async function readNew(path: string, c: Cursor, onLine: (line: string) => void): Promise<'same' | 'read' | 'reset' | 'gone'> {
  const fh = await open(path, 'r').catch(() => null)
  if (!fh) return 'gone'
  try {
    const st = await fh.stat()
    if ((c.ino && st.ino !== c.ino) || st.size < c.offset) return 'reset'
    if (st.size === c.size && st.mtimeMs === c.mtimeMs) return 'same'
    let pos = c.offset
    let carry = Buffer.alloc(0)
    while (pos < st.size) {
      const chunk = Buffer.alloc(Math.min(CHUNK, st.size - pos))
      const { bytesRead } = await fh.read(chunk, 0, chunk.length, pos)
      if (!bytesRead) break
      pos += bytesRead
      const buf = carry.length ? Buffer.concat([carry, chunk.subarray(0, bytesRead)]) : chunk.subarray(0, bytesRead)
      let start = 0
      for (let nl = buf.indexOf(10, start); nl >= 0; nl = buf.indexOf(10, start)) {
        if (nl > start) onLine(buf.toString('utf8', start, nl))
        start = nl + 1
      }
      carry = buf.subarray(start)
    }
    let unread = carry.length
    if (unread && parse(carry.toString('utf8'))) {
      onLine(carry.toString('utf8'))
      unread = 0
    }
    c.offset = pos - unread
    c.size = st.size
    c.mtimeMs = st.mtimeMs
    c.ino = st.ino
    return 'read'
  } finally {
    await fh.close()
  }
}

interface NodeRec {
  id: string
  kind: AgentKind
  machine: AgentMachine
  title: string
  agentType: string | null
  parentId: string | null
  background: boolean | null
  agentId: string | null
  evidence?: string
}

type Op = { at: string | null; seq: number } & (
  | { op: 'event'; node: string; event: AgentEvent }
  | { op: 'spawn'; parent: string; toolUseId: string; description: string | null; agentType: string | null; background: boolean | null }
  | { op: 'result'; toolUseId: string; agentId: string | null; launched: boolean; error: string | null; interrupted: boolean }
  | { op: 'notify'; toolUseId: string; status: string; summary: string | null }
)

interface Meta {
  agentType?: string
  description?: string
  toolUseId?: string
  requestShape?: string
}

const NOTIFICATION = /<task-notification>[\s\S]*?<\/task-notification>/g
const INTERRUPTED = /^\[Request interrupted by user/

function notifications(text: string, at: string | null, seq: () => number): Op[] {
  if (!text.includes('<task-notification>')) return []
  return [...text.matchAll(NOTIFICATION)].flatMap((m) => {
    const tag = (name: string) => m[0].match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1]?.trim() ?? null
    const toolUseId = tag('tool-use-id')
    const status = tag('status')
    return toolUseId && status ? [{ op: 'notify' as const, at, seq: seq(), toolUseId, status, summary: tag('summary') }] : []
  })
}

function toolSummary(view: ReturnType<typeof claudeToolView>): string {
  const s = view.description && view.kind === 'agent' ? view.description : (view.command ?? view.files?.[0]?.path ?? view.subject ?? view.description ?? '')
  const line = s.split('\n')[0].trim()
  return line.length > 120 ? `${line.slice(0, 119)}…` : line
}

const ROLE_WORDS: [AgentRole, RegExp][] = [
  ['reviewer', /review|audit|critique|judge/i],
  ['verifier', /verif|validat|\btests?\b|\bqa\b|\bcheck/i],
  ['planner', /\bplan|architect/i],
  ['explorer', /explor|survey|research|investigat|search|\bfind|\blook|\bscan|\bmap\b/i],
  ['worker', /implement|\bbuild|\bfix|\bwrite|\badd\b|refactor|\bfinish|replicat|\bport|migrat|\bcreate|\bmake/i]
]
const GENERIC_TYPES = /^(general-purpose|claude|default|fork)$/i

function inferRole(agentType: string | null, description: string | null): { role: AgentRole; roleFrom: 'agentType' | 'description' | null } {
  if (agentType && !GENERIC_TYPES.test(agentType)) for (const [role, re] of ROLE_WORDS) if (re.test(agentType)) return { role, roleFrom: 'agentType' }
  if (description) for (const [role, re] of ROLE_WORDS) if (re.test(description)) return { role, roleFrom: 'description' }
  return { role: 'other', roleFrom: null }
}

class SessionGraph {
  private main = cursor()
  private agents = new Map<string, { cursor: Cursor; meta: Meta | null; firstSeen: number }>()
  private codex = new Map<string, { path: string; cursor: Cursor }>()
  private nodes = new Map<string, NodeRec>()
  private agentCalls = new Set<string>()
  private agentToNode = new Map<string, string>()
  private seq = 0
  private codexAt = 0
  private chain: Promise<unknown> = Promise.resolve()

  constructor(
    readonly sessionId: string,
    private path: string
  ) {
    this.reset()
  }

  private get dir(): string {
    return join(this.path.replace(/\.jsonl$/, ''), 'subagents')
  }

  private reset(): void {
    this.main = cursor()
    this.agents.clear()
    for (const c of this.codex.values()) c.cursor = cursor()
    this.nodes.clear()
    this.agentCalls.clear()
    this.agentToNode.clear()
    this.nodes.set(this.sessionId, { id: this.sessionId, kind: 'orchestrator', machine: initialMachine('orchestrator'), title: '', agentType: null, parentId: null, background: null, agentId: null })
  }

  update(summary: SessionSummary, catalog: SessionCatalog): Promise<AgentGraph> {
    const next = this.chain.then(() => this.read(summary, catalog))
    this.chain = next.catch(() => {})
    return next
  }

  private async read(summary: SessionSummary, catalog: SessionCatalog): Promise<AgentGraph> {
    if (summary.path !== this.path) {
      this.path = summary.path
      this.reset()
    }
    const ops: Op[] = []
    const seq = () => this.seq++
    if ((await readNew(this.path, this.main, (line) => this.claudeLine(line, this.sessionId, this.main, ops, seq, true))) === 'reset') {
      this.reset()
      return this.read(summary, catalog)
    }

    for (const name of await readdir(this.dir).catch(() => [] as string[])) {
      const m = name.match(/^agent-([\w-]+)\.jsonl$/)
      if (!m) continue
      const agentId = m[1]
      let a = this.agents.get(agentId)
      if (!a) this.agents.set(agentId, (a = { cursor: cursor(), meta: null, firstSeen: Date.now() }))
      if (!a.meta) {
        a.meta = await readFile(join(this.dir, `agent-${agentId}.meta.json`), 'utf8').then((t) => parse(t) as Meta | null, () => null)
        if (a.meta?.toolUseId) this.adopt(a.meta.toolUseId, agentId, a.meta)
      }
      let owner = this.agentToNode.get(agentId)
      if (!owner) {
        if (Date.now() - a.firstSeen < META_GRACE_MS) continue
        owner = `agent:${agentId}`
        this.agentToNode.set(agentId, owner)
        this.node(owner, 'subagent', { agentId, title: agentId })
      }
      const ownerId = owner
      const r = await readNew(join(this.dir, name), a.cursor, (line) => this.claudeLine(line, ownerId, a!.cursor, ops, seq, false))
      if (r === 'reset') {
        this.reset()
        return this.read(summary, catalog)
      }
    }

    await this.readCodex(summary, catalog, ops, seq)

    ops.sort((x, y) => (x.at && y.at && x.at !== y.at ? (x.at < y.at ? -1 : 1) : x.seq - y.seq))
    for (const op of ops) this.apply(op)
    return this.graph(summary)
  }

  private async readCodex(summary: SessionSummary, catalog: SessionCatalog, ops: Op[], seq: () => number): Promise<void> {
    if (Date.now() - this.codexAt > CODEX_EVERY_MS) {
      this.codexAt = Date.now()
      for (const { worker, evidence } of await catalog.workers(summary).catch(() => [])) {
        const id = `codex:${worker.id}`
        const n = this.node(id, 'codex', { title: worker.title })
        n.parentId = this.sessionId
        n.evidence = evidence
        const known = this.codex.get(id)
        if (!known || known.path !== worker.path) this.codex.set(id, { path: worker.path, cursor: cursor() })
      }
    }
    for (const [id, c] of this.codex) {
      if ((await readNew(c.path, c.cursor, (line) => codexLine(line, id, c.cursor, ops, seq))) === 'reset') {
        const n = this.nodes.get(id)!
        n.machine = initialMachine('codex')
        c.cursor = cursor()
        await readNew(c.path, c.cursor, (line) => codexLine(line, id, c.cursor, ops, seq))
      }
    }
  }

  private adopt(toolUseId: string, agentId: string, meta?: Meta): void {
    this.agentToNode.set(agentId, toolUseId)
    this.agentCalls.add(toolUseId)
    const n = this.node(toolUseId, 'subagent', {})
    n.agentId = agentId
    if (meta?.description && !n.title) n.title = meta.description
    if (meta?.agentType) n.agentType = meta.agentType
    if (meta?.requestShape) n.background = meta.requestShape === 'background'
  }

  private node(id: string, kind: AgentKind, init: Partial<NodeRec>): NodeRec {
    let n = this.nodes.get(id)
    if (!n) {
      n = { id, kind, machine: initialMachine(kind), title: '', agentType: null, parentId: null, background: null, agentId: null, ...init }
      this.nodes.set(id, n)
    }
    return n
  }

  private claudeLine(line: string, owner: string, c: Cursor, ops: Op[], seq: () => number, isMain: boolean): void {
    if (!line.includes('"type":"assistant"') && !line.includes('"type":"user"') && !line.includes('"type":"system"') && !line.includes('<task-notification>')) return
    const o = parse(line)
    if (!o) return
    if (o.timestamp) c.lastAt = o.timestamp
    const at: string | null = o.timestamp ?? c.lastAt
    if (isMain && o.isSidechain) return
    const ev = (event: AgentEvent) => ops.push({ op: 'event', at, seq: seq(), node: owner, event })

    if (o.type === 'queue-operation') {
      if (o.operation === 'enqueue' && typeof o.content === 'string') ops.push(...notifications(o.content, at, seq))
      return
    }
    if (o.type === 'attachment') {
      if (o.attachment?.type === 'queued_command' && typeof o.attachment.prompt === 'string') ops.push(...notifications(o.attachment.prompt, at, seq))
      return
    }
    if (o.type === 'system') {
      if (o.subtype === 'turn_duration' || o.subtype === 'stop_hook_summary') ev({ type: 'turn_end', at })
      else if (o.subtype === 'api_error') ev({ type: 'error', at, message: String(o.error?.message ?? o.content ?? 'API error') })
      return
    }
    const content = o.message?.content
    if (o.type === 'user') {
      if (o.isCompactSummary) return
      const texts = typeof content === 'string' ? [content] : (Array.isArray(content) ? content : []).filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text as string)
      for (const block of Array.isArray(content) ? content : []) if (block?.type === 'tool_result') this.toolResult(block, o.toolUseResult, owner, at, ops, seq)
      let prompted = false
      for (const t of texts) {
        ops.push(...notifications(t, at, seq))
        if (INTERRUPTED.test(t.trim())) ev({ type: 'interrupted', at })
        else if (!o.isMeta && !prompted && t.trim() && !isPlumbing(t)) {
          prompted = true
          ev({ type: 'prompt', at })
        }
      }
      return
    }
    if (o.type !== 'assistant') return
    if (o.isApiErrorMessage) ev({ type: 'error', at, message: textOf(content) || 'API error' })
    for (const block of Array.isArray(content) ? content : []) {
      if (block?.type === 'thinking' || block?.type === 'redacted_thinking') ev({ type: 'thinking', at })
      else if (block?.type === 'text' && typeof block.text === 'string' && !o.isApiErrorMessage) ev({ type: 'text', at, text: block.text })
      else if (block?.type === 'tool_use' && typeof block.id === 'string') {
        const view = claudeToolView(block.name, block.input)
        const tool: ToolCall = { id: block.id, name: block.name, summary: toolSummary(view) }
        if (block.name === 'Agent' || block.name === 'Task') {
          this.agentCalls.add(block.id)
          const known = this.nodes.get(block.id)?.background
          const background = known ?? (block.input?.run_in_background === false ? false : block.input?.run_in_background === true ? true : null)
          ev({ type: 'tool_start', at, tool, blocking: background === false })
          ops.push({
            op: 'spawn',
            at,
            seq: seq(),
            parent: owner,
            toolUseId: block.id,
            description: typeof block.input?.description === 'string' ? block.input.description : null,
            agentType: typeof block.input?.subagent_type === 'string' ? block.input.subagent_type : null,
            background
          })
        } else ev({ type: 'tool_start', at, tool })
      }
    }
    const stop = o.message?.stop_reason
    if (stop === 'end_turn' || stop === 'stop_sequence') ev({ type: 'turn_end', at })
  }

  private toolResult(block: any, result: any, owner: string, at: string | null, ops: Op[], seq: () => number): void {
    const id = block.tool_use_id
    if (typeof id !== 'string') return
    const text = textOf(block.content)
    const interrupted = INTERRUPTED.test(text.trim())
    const error = block.is_error ? text.trim() || 'Tool failed' : null
    ops.push({ op: 'event', at, seq: seq(), node: owner, event: { type: 'tool_end', at, id, error } })
    if (!this.agentCalls.has(id)) return
    const launched = result?.status === 'async_launched'
    const agentId = typeof result?.agentId === 'string' ? result.agentId : (text.match(/agentId: ([\w-]+)/)?.[1] ?? null)
    ops.push({ op: 'result', at, seq: seq(), toolUseId: id, agentId, launched, error, interrupted })
  }

  private apply(op: Op): void {
    if (op.op === 'event') return this.send(op.node, op.event)
    if (op.op === 'spawn') {
      const n = this.node(op.toolUseId, 'subagent', {})
      n.title ||= op.description ?? ''
      n.agentType ??= op.agentType
      n.background ??= op.background
      if (!n.machine.context.startedAt) n.machine = { ...n.machine, context: { ...n.machine.context, startedAt: op.at, updatedAt: op.at } }
      if (n.parentId !== op.parent) {
        n.parentId = op.parent
        if (!isFinal(n.machine.state)) this.send(op.parent, { type: 'child_started', at: op.at, id: n.id })
      }
      return
    }
    const n = this.nodes.get(op.toolUseId)
    if (op.op === 'result') {
      if (!n) return
      if (op.agentId && !n.agentId) {
        n.agentId = op.agentId
        this.agentToNode.set(op.agentId, n.id)
      }
      if (op.launched) n.background = true
      else {
        if (n.background === null) n.background = false
        const outcome = op.interrupted ? 'stopped' : op.error ? 'failed' : 'completed'
        this.send(n.id, { type: 'finished', at: op.at, outcome, detail: op.interrupted ? 'Interrupted' : op.error })
      }
      return
    }
    if (!n || n.kind !== 'subagent') return
    const outcome = op.status === 'completed' ? 'completed' : op.status === 'failed' ? 'failed' : op.status === 'killed' ? 'killed' : 'stopped'
    this.send(n.id, { type: 'finished', at: op.at, outcome, detail: outcome === 'completed' ? null : op.summary })
  }

  private send(id: string, event: AgentEvent): void {
    const n = this.nodes.get(id)
    if (!n) return
    const before = n.machine
    n.machine = transition(before, event)
    if (n.machine === before || !n.parentId) return
    const was = isFinal(before.state)
    const now = isFinal(n.machine.state)
    if (!was && now) this.send(n.parentId, { type: 'child_ended', at: event.at, id })
    else if (was && !now) this.send(n.parentId, { type: 'child_started', at: event.at, id })
  }

  private graph(summary: SessionSummary): AgentGraph {
    const root = this.sessionId
    const nodes: GraphNode[] = []
    const edges: GraphEdge[] = []
    const ordered = [...this.nodes.values()].sort((a, b) => {
      const rank = (n: NodeRec) => (n.kind === 'orchestrator' ? 0 : n.kind === 'subagent' ? 1 : 2)
      return rank(a) - rank(b) || (a.machine.context.startedAt ?? '').localeCompare(b.machine.context.startedAt ?? '') || a.id.localeCompare(b.id)
    })
    let updatedAt: string | null = null
    for (const n of ordered) {
      const { state, context } = n.machine
      const parentId = n.kind === 'orchestrator' ? null : n.parentId && this.nodes.has(n.parentId) ? n.parentId : root
      const inferred = n.kind === 'orchestrator' ? { role: null, roleFrom: null } : n.kind === 'codex' ? { role: 'worker' as const, roleFrom: 'link' as const } : inferRole(n.agentType, n.title)
      nodes.push({
        id: n.id,
        kind: n.kind,
        ...inferred,
        title: n.kind === 'orchestrator' ? summary.title : n.title || n.agentId || 'Subagent',
        agentType: n.agentType,
        parentId,
        state: state.status,
        startedAt: context.startedAt,
        endedAt: context.endedAt,
        updatedAt: context.updatedAt,
        currentTool: state.status === 'tool' ? { name: state.tool.name, summary: state.tool.summary } : null,
        toolCalls: context.toolCalls,
        toolErrors: context.toolErrors,
        lastText: context.lastText,
        error: state.status === 'failed' ? state.error : state.status === 'stopped' ? state.reason : context.lastError,
        background: n.background,
        ref:
          n.kind === 'orchestrator'
            ? { kind: 'session', provider: 'claude-code', id: root }
            : n.kind === 'codex'
              ? { kind: 'session', provider: 'codex', id: n.id.slice('codex:'.length) }
              : n.agentId
                ? { kind: 'subagent', provider: 'claude-code', sessionId: root, agentId: n.agentId }
                : null,
        ...(n.evidence ? { evidence: n.evidence } : {})
      })
      if (parentId) edges.push({ from: parentId, to: n.id, kind: n.kind === 'codex' ? 'drives' : 'spawned' })
      if (context.updatedAt && (!updatedAt || context.updatedAt > updatedAt)) updatedAt = context.updatedAt
    }
    return { provider: 'claude-code', sessionId: root, title: summary.title, root, nodes, edges, updatedAt }
  }
}

function codexLine(line: string, node: string, c: Cursor, ops: Op[], seq: () => number): void {
  if (!line.includes('"response_item"') && !line.includes('"event_msg"')) return
  const o = parse(line)
  if (!o) return
  if (o.timestamp) c.lastAt = o.timestamp
  const at: string | null = o.timestamp ?? c.lastAt
  const ev = (event: AgentEvent) => ops.push({ op: 'event', at, seq: seq(), node, event })
  const p = o.payload ?? {}
  if (o.type === 'event_msg') {
    if (p.type === 'task_started') ev({ type: 'prompt', at })
    else if (p.type === 'task_complete') ev({ type: 'turn_end', at })
    else if (p.type === 'turn_aborted') ev({ type: 'interrupted', at })
    else if (p.type === 'error') ev({ type: 'error', at, message: String(p.message ?? 'Error') })
    return
  }
  if (o.type !== 'response_item') return
  if (p.type === 'reasoning') ev({ type: 'thinking', at })
  else if (p.type === 'message' && p.role === 'assistant') {
    const text = (Array.isArray(p.content) ? p.content : []).map((b: any) => b?.text ?? '').join('')
    if (text.trim()) ev({ type: 'text', at, text })
  } else if ((p.type === 'function_call' || p.type === 'custom_tool_call' || p.type === 'local_shell_call') && p.call_id) {
    const raw = p.arguments ?? p.input ?? (p.action ? JSON.stringify({ action: p.action }) : '')
    const name = p.namespace ? `${p.namespace}.${p.name}` : (p.name ?? p.type)
    ev({ type: 'tool_start', at, tool: { id: p.call_id, name, summary: toolSummary(codexToolView(p.namespace ? '' : (p.name ?? p.type), typeof raw === 'string' ? raw : JSON.stringify(raw))) } })
  } else if ((p.type === 'function_call_output' || p.type === 'custom_tool_call_output' || p.type === 'local_shell_call_output') && p.call_id) {
    ev({ type: 'tool_end', at, id: p.call_id, error: null })
  }
}

export class AgentGraphs {
  private graphs = new Map<string, SessionGraph>()
  private transcripts = new Map<string, { key: string; transcript: FullTranscript }>()

  private watched = new Map<string, SessionGraph>()

  constructor(private catalog: SessionCatalog) {}

  async active(): Promise<ActiveSubagent[]> {
    const now = Date.now()
    const sessions = (await this.catalog.list()).filter(
      (s) => s.provider === 'claude-code' && !s.archived && (this.watched.has(s.id) || now - Date.parse(s.updatedAt) < ACTIVE_WINDOW_MS)
    )
    const out: ActiveSubagent[] = []
    const keep = new Set<string>()
    for (const summary of sessions) {
      let g = this.watched.get(summary.id)
      if (!g) this.watched.set(summary.id, (g = new SessionGraph(summary.id, summary.path)))
      const graph = await g.update(summary, this.catalog)
      const working = graph.nodes.filter(
        (n) => n.kind === 'subagent' && WORKING.includes(n.state) && now - Date.parse(n.updatedAt ?? n.startedAt ?? '') < ACTIVE_WINDOW_MS
      )
      if (working.length) keep.add(summary.id)
      const byId = new Map(graph.nodes.map((n) => [n.id, n]))
      const depth = (n: GraphNode): number => {
        const parent = n.parentId ? byId.get(n.parentId) : undefined
        return parent && parent.kind === 'subagent' ? 1 + depth(parent) : 1
      }
      for (const n of working) {
        if (n.ref?.kind !== 'subagent') continue
        out.push({ sessionId: summary.id, agentId: n.ref.agentId, title: n.title, state: n.state, depth: depth(n), updatedAt: n.updatedAt })
      }
    }
    for (const id of this.watched.keys()) if (!keep.has(id) && !sessions.some((s) => s.id === id && now - Date.parse(s.updatedAt) < ACTIVE_WINDOW_MS)) this.watched.delete(id)
    return out
  }

  async session(provider: Provider, id: string): Promise<AgentGraph | null> {
    if (provider !== 'claude-code') return null
    const summary = await this.catalog.find(provider, id)
    if (!summary) return null
    let g = this.graphs.get(id)
    if (!g) {
      g = new SessionGraph(id, summary.path)
      if (this.graphs.size >= KEPT_SESSIONS) this.graphs.delete(this.graphs.keys().next().value!)
    } else this.graphs.delete(id)
    this.graphs.set(id, g)
    return logRead(() => g.update(summary, this.catalog))
  }

  async agentTranscript(provider: Provider, sessionId: string, agentId: string, limit?: number): Promise<SessionTranscript | null> {
    if (provider !== 'claude-code' || !/^[\w-]+$/.test(agentId)) return null
    const lead = await this.catalog.find(provider, sessionId)
    if (!lead) return null
    const dir = join(lead.path.replace(/\.jsonl$/, ''), 'subagents')
    const path = join(dir, `agent-${agentId}.jsonl`)
    const st = await stat(path).catch(() => null)
    if (!st) return null
    const key = `${st.size}:${st.mtimeMs}`
    const hit = this.transcripts.get(path)
    if (hit?.key === key) return present(hit.transcript, limit)
    const meta: Meta | null = await readFile(join(dir, `agent-${agentId}.meta.json`), 'utf8').then((t) => parse(t), () => null)
    const summary: SessionSummary = {
      provider: 'claude-code',
      id: agentId,
      title: meta?.description || `Subagent ${agentId}`,
      cwd: lead.cwd,
      branch: lead.branch,
      updatedAt: st.mtime.toISOString(),
      startedAt: null,
      cliVersion: lead.cliVersion,
      path,
      sizeBytes: st.size
    }
    const full = await readClaude(path, summary, { sidechain: true })
    const first = full.items.find((i) => i.time)
    full.summary = { ...summary, startedAt: first?.time ?? null }
    full.resumeCommand = lead.cwd ? `cd ${shellQuote(lead.cwd)} && claude --resume ${lead.id}` : `claude --resume ${lead.id}`
    if (this.transcripts.size > 8) this.transcripts.clear()
    this.transcripts.set(path, { key, transcript: full })
    return present(full, limit)
  }
}
