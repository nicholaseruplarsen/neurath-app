export type ToolChatKind = 'task' | 'coordinator' | 'orchestrator' | 'jarvis' | 'judge' | 'peer' | 'partner'

export type CallRec = [id: string, tool: string, method: string, at: number, ms: number, status: CallStatus, session: string]
export type CallStatus = 1 | 0 | -1

export interface UseCounts {
  today: number
  week: number
  total: number
  errors: number
  unanswered: number
  p50: number | null
  p95: number | null
  lastAt: number | null
}

export interface AgentUse extends UseCounts {
  agent: string
  session: string
}

export interface MethodUse extends UseCounts {
  method: string
  tier: 'read' | 'act' | 'confirm' | 'left_out'
}

export interface SlowCall {
  at: number
  ms: number
  agent: string
  session: string
  method: string
  error: boolean
}

export interface ToolRow extends UseCounts {
  name: string
  description: string
  kinds: ToolChatKind[]
  agents: AgentUse[]
  methods: MethodUse[]
  slowest: SlowCall[]
}

export interface ToolHost {
  name: string
  files: number
  calls: number
  error: string | null
}

export interface ToolsView {
  at: number
  tools: ToolRow[]
  hosts: ToolHost[]
  reading: { done: number; total: number } | null
}

export type ToolSummary = Omit<ToolRow, 'agents' | 'methods' | 'slowest'>
export type ToolCalls = Pick<ToolRow, 'agents' | 'methods' | 'slowest'>
export interface ToolsList extends Omit<ToolsView, 'tools'> {
  tools: ToolSummary[]
}

export const slimTools = (v: ToolsView): ToolsList => ({ ...v, tools: v.tools.map(({ agents: _a, methods: _m, slowest: _s, ...row }) => row) })

export function toolCalls(v: ToolsView, name: string): ToolCalls | null {
  const t = v.tools.find((r) => r.name === name)
  return t ? { agents: t.agents, methods: t.methods, slowest: t.slowest } : null
}

export type ToolSort ='calls' | 'failures' | 'slowness'
export const TOOL_SORTS: ToolSort[] = ['calls', 'failures', 'slowness']

export const KIND_LABEL: Record<ToolChatKind, string> = { task: 'Tasks', coordinator: 'Coordinators', orchestrator: 'Orchestrators', jarvis: 'Jarvis', judge: 'Judges', peer: 'Codex agents', partner: 'Idea partners' }
