import { backendPoll, usePolled, usePolledPick } from './polled'
import type { ActiveSubagent, AgentGraph, GraphNode, GraphRef } from '../../../shared/graph'
import type { Provider, SessionTranscript } from '../../../shared/sessions'

export type { ActiveSubagent, AgentGraph, GraphNode, GraphRef }

const GRAPH_POLL_MS = 1000
const graphKey = (provider: Provider, id: string) => `graph:${provider}:${id}`
const loadGraph = (provider: Provider, id: string) => backendPoll<AgentGraph | null>('graph.session', provider, id)

export function useAgentGraph(provider: Provider, id: string, pollMs = GRAPH_POLL_MS): { graph: AgentGraph | null; loaded: boolean; error: string | null } {
  const { value, error, loaded } = usePolled(graphKey(provider, id), loadGraph(provider, id), pollMs)
  return { graph: value, loaded: loaded || error !== null, error }
}

const toMinute = (iso: string | null) => (iso ? new Date(Math.floor(Date.parse(iso) / 60_000) * 60_000).toISOString() : iso)

export function useCardAgents(provider: Provider, id: string, pollMs: number, shown: number): GraphNode[] {
  return usePolledPick(
    graphKey(provider, id),
    loadGraph(provider, id),
    pollMs,
    (v) =>
      (v?.nodes ?? [])
        .filter((n) => n.kind !== 'orchestrator')
        .sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''))
        .map((n, i) => (i < shown ? n : { ...n, updatedAt: toMinute(n.updatedAt), lastText: null, currentTool: null, toolCalls: 0, toolErrors: 0 })),
    String(shown)
  ).value
}

export function useAgentTranscript(
  provider: Provider,
  sessionId: string,
  agentId: string,
  limit?: number,
  live = true
): { transcript: SessionTranscript | null; loaded: boolean; error: string | null } {
  const { value, error } = usePolled(
    `graph.agentTranscript:${provider}:${sessionId}:${agentId}:${limit ?? ''}`,
    () => (agentId ? window.neurath.call<SessionTranscript | null>('graph.agentTranscript', provider, sessionId, agentId, limit) : Promise.resolve(null)).then((transcript) => ({ transcript })),
    live ? 2000 : 10_000
  )
  return { transcript: value?.transcript ?? null, loaded: value !== null || error !== null, error }
}

export const SIDEBAR_SUBAGENTS = 'sidebar.subagents'

export function useActiveSubagents(enabled: boolean): ActiveSubagent[] {
  const { value } = usePolled(
    `graph.active:${enabled}`,
    () => (enabled ? window.neurath.call<ActiveSubagent[]>('graph.active') : Promise.resolve([])),
    enabled ? GRAPH_POLL_MS * 2 : 60 * 60_000
  )
  return value ?? []
}
