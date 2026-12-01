export type AgentKind = 'orchestrator' | 'subagent' | 'codex'

export interface ToolCall {
  id: string
  name: string
  summary: string
}

export type AgentState =
  | { status: 'spawning' }
  | { status: 'running'; phase: 'thinking' | 'writing' }
  | { status: 'tool'; tool: ToolCall }
  | { status: 'waiting' }
  | { status: 'idle' }
  | { status: 'done' }
  | { status: 'failed'; error: string | null }
  | { status: 'stopped'; reason: string | null }

export type AgentStatus = AgentState['status']

export interface AgentContext {
  kind: AgentKind
  startedAt: string | null
  endedAt: string | null
  updatedAt: string | null
  toolCalls: number
  toolErrors: number
  pending: ToolCall[]
  blocking: string[]
  children: string[]
  lastText: string | null
  lastError: string | null
}

export interface AgentMachine {
  state: AgentState
  context: AgentContext
}

export type AgentEvent =
  | { type: 'prompt'; at: string | null }
  | { type: 'thinking'; at: string | null }
  | { type: 'text'; at: string | null; text: string }
  | { type: 'tool_start'; at: string | null; tool: ToolCall; blocking?: boolean }
  | { type: 'tool_end'; at: string | null; id: string; error: string | null }
  | { type: 'turn_end'; at: string | null }
  | { type: 'interrupted'; at: string | null }
  | { type: 'error'; at: string | null; message: string }
  | { type: 'finished'; at: string | null; outcome: 'completed' | 'failed' | 'killed' | 'stopped'; detail?: string | null }
  | { type: 'child_started'; at: string | null; id: string }
  | { type: 'child_ended'; at: string | null; id: string }

export type AgentEventType = AgentEvent['type']

const FINAL: ReadonlySet<AgentStatus> = new Set(['done', 'failed', 'stopped'])

export const isFinal = (s: AgentState | AgentStatus): boolean => FINAL.has(typeof s === 'string' ? s : s.status)
export const isActive = (s: AgentState | AgentStatus): boolean => ['spawning', 'running', 'tool'].includes(typeof s === 'string' ? s : s.status)

export function initialMachine(kind: AgentKind, at: string | null = null): AgentMachine {
  return {
    state: kind === 'subagent' ? { status: 'spawning' } : { status: 'idle' },
    context: { kind, startedAt: at, endedAt: null, updatedAt: at, toolCalls: 0, toolErrors: 0, pending: [], blocking: [], children: [], lastText: null, lastError: null }
  }
}

type Handler<E extends AgentEvent = AgentEvent> = (m: AgentMachine, e: E) => AgentMachine | null
type Handlers = { [T in AgentEventType]?: Handler<Extract<AgentEvent, { type: T }>> }

const SNIPPET = 240

function snippet(text: string): string {
  const s = text.replace(/\s+/g, ' ').trim()
  return s.length > SNIPPET ? `${s.slice(0, SNIPPET - 1)}…` : s
}

const later = (a: string | null, b: string | null) => (a && b ? (a > b ? a : b) : (a ?? b))
const ctx = (m: AgentMachine, patch: Partial<AgentContext>): AgentContext => ({ ...m.context, ...patch })

function settle(c: AgentContext, phase: 'thinking' | 'writing' = 'thinking'): AgentState {
  if (c.blocking.length) return { status: 'waiting' }
  const tool = c.pending[c.pending.length - 1]
  return tool ? { status: 'tool', tool } : { status: 'running', phase }
}

const afterTurn = (c: AgentContext): AgentState => (c.children.length ? { status: 'waiting' } : { status: 'idle' })

const thinking: Handler<Extract<AgentEvent, { type: 'thinking' }>> = (m) => ({ state: settle(m.context, 'thinking'), context: m.context })
const text: Handler<Extract<AgentEvent, { type: 'text' }>> = (m, e) => {
  const c = ctx(m, { lastText: e.text.trim() ? snippet(e.text) : m.context.lastText })
  return { state: settle(c, 'writing'), context: c }
}
const toolStart: Handler<Extract<AgentEvent, { type: 'tool_start' }>> = (m, e) => {
  if (m.context.pending.some((t) => t.id === e.tool.id)) return null
  const c = ctx(m, { toolCalls: m.context.toolCalls + 1, pending: [...m.context.pending, e.tool], blocking: e.blocking ? [...m.context.blocking, e.tool.id] : m.context.blocking })
  return { state: settle(c), context: c }
}
const toolEnd: Handler<Extract<AgentEvent, { type: 'tool_end' }>> = (m, e) => {
  if (!m.context.pending.some((t) => t.id === e.id)) return null
  const c = ctx(m, { pending: m.context.pending.filter((t) => t.id !== e.id), blocking: m.context.blocking.filter((id) => id !== e.id), toolErrors: m.context.toolErrors + (e.error === null ? 0 : 1) })
  return { state: settle(c), context: c }
}
const turnEnd: Handler = (m) => {
  const c = ctx(m, { pending: [], blocking: [] })
  return { state: afterTurn(c), context: c }
}
const interrupted: Handler = (m, e) => {
  if (m.context.kind !== 'subagent') return turnEnd(m, e)
  return { state: { status: 'stopped', reason: 'Interrupted' }, context: ctx(m, { pending: [], blocking: [], endedAt: e.at }) }
}
const error: Handler<Extract<AgentEvent, { type: 'error' }>> = (m, e) => ({ state: m.state, context: ctx(m, { lastError: snippet(e.message) }) })
const finished: Handler<Extract<AgentEvent, { type: 'finished' }>> = (m, e) => {
  if (m.context.kind !== 'subagent') return null
  const c = ctx(m, { pending: [], blocking: [], endedAt: e.at, lastError: e.outcome === 'failed' ? (e.detail ? snippet(e.detail) : m.context.lastError) : m.context.lastError })
  const state: AgentState =
    e.outcome === 'completed' ? { status: 'done' } : e.outcome === 'failed' ? { status: 'failed', error: c.lastError } : { status: 'stopped', reason: e.detail ?? (e.outcome === 'killed' ? 'Killed' : 'Stopped') }
  return { state, context: c }
}
const childStarted: Handler<Extract<AgentEvent, { type: 'child_started' }>> = (m, e) =>
  m.context.children.includes(e.id) ? null : { state: m.state, context: ctx(m, { children: [...m.context.children, e.id] }) }
const childEnded: Handler<Extract<AgentEvent, { type: 'child_ended' }>> = (m, e) => {
  if (!m.context.children.includes(e.id)) return null
  const c = ctx(m, { children: m.context.children.filter((id) => id !== e.id) })
  const state = m.state.status === 'waiting' && !c.blocking.length && !c.children.length && !c.pending.length ? { status: 'idle' as const } : m.state
  return { state, context: c }
}
const prompt: Handler = (m) => ({ state: settle(m.context), context: ctx(m, { lastError: null }) })

const live: Handlers = {
  prompt,
  thinking,
  text,
  tool_start: toolStart,
  tool_end: toolEnd,
  turn_end: turnEnd,
  interrupted,
  error,
  finished,
  child_started: childStarted,
  child_ended: childEnded
}

const ended: Handlers = {
  prompt: (m, e) => (e.at && m.context.endedAt && e.at > m.context.endedAt ? { state: { status: 'running', phase: 'thinking' }, context: ctx(m, { endedAt: null }) } : null),
  child_started: childStarted,
  child_ended: (m, e) => (m.context.children.includes(e.id) ? { state: m.state, context: ctx(m, { children: m.context.children.filter((id) => id !== e.id) }) } : null)
}

const spawning: Handlers = {
  prompt: (m) => ({ state: m.state, context: m.context }),
  thinking,
  text,
  tool_start: toolStart,
  tool_end: toolEnd,
  interrupted,
  error,
  finished,
  child_started: childStarted,
  child_ended: childEnded
}

export const TRANSITIONS: { readonly [S in AgentStatus]: Handlers } = {
  spawning,
  running: live,
  tool: live,
  waiting: live,
  idle: live,
  done: ended,
  failed: ended,
  stopped: ended
}

export function transition(m: AgentMachine, event: AgentEvent): AgentMachine {
  const handler = TRANSITIONS[m.state.status][event.type] as Handler | undefined
  const next = handler?.(m, event)
  if (!next) return m
  return { state: next.state, context: { ...next.context, startedAt: next.context.startedAt ?? event.at, updatedAt: later(next.context.updatedAt, event.at) } }
}

export function run(m: AgentMachine, events: Iterable<AgentEvent>): AgentMachine {
  for (const e of events) m = transition(m, e)
  return m
}
