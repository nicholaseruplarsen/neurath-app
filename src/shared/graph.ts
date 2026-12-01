import type { AgentKind, AgentStatus } from './agent-machine'
import type { Provider } from './sessions'

export type { AgentKind, AgentStatus }

export type AgentRole = 'worker' | 'explorer' | 'planner' | 'reviewer' | 'verifier' | 'other'

export type GraphRef = { kind: 'session'; provider: Provider; id: string } | { kind: 'subagent'; provider: 'claude-code'; sessionId: string; agentId: string }

export interface GraphNode {
  id: string
  kind: AgentKind
  role: AgentRole | null
  roleFrom: 'agentType' | 'description' | 'link' | null
  title: string
  agentType: string | null
  parentId: string | null
  state: AgentStatus
  startedAt: string | null
  endedAt: string | null
  updatedAt: string | null
  currentTool: { name: string; summary: string } | null
  toolCalls: number
  toolErrors: number
  lastText: string | null
  error: string | null
  background: boolean | null
  ref: GraphRef | null
  evidence?: string
}

export interface GraphEdge {
  from: string
  to: string
  kind: 'spawned' | 'drives'
}

export interface AgentGraph {
  provider: 'claude-code'
  sessionId: string
  title: string
  root: string
  nodes: GraphNode[]
  edges: GraphEdge[]
  updatedAt: string | null
}

export interface ActiveSubagent {
  sessionId: string
  agentId: string
  title: string
  state: AgentStatus
  depth: number
  updatedAt: string | null
}
