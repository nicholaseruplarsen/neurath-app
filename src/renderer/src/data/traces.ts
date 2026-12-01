import { loadPersistent } from '@/data/persist'
import { warm } from '@/data/polled'
import type { TraceQuery, TraceStats, TraceSummary } from '../../../shared/trace'

export const FILTERS = {
  send: { label: 'Sends', title: 'Each send from Enter to its first token, with the calls and the chat turn it started', q: { kind: 'send', since: 24 } },
  turn: { label: 'Turns', title: 'Chat turns: model calls, tool calls and MCP calls', q: { kind: 'turn', since: 24 } },
  rpc: { label: 'Calls', title: 'Backend calls of 50 ms or more in the last hour', q: { kind: 'rpc', since: 1, minMs: 50 } },
  slow: { label: 'Slow', title: 'Anything that took a second or more today', q: { since: 24, minMs: 1000 } },
  frame: { label: 'Frames', title: 'The window’s long frames (50 ms or more)', q: { kind: 'frame', since: 24 } }
} as const
export type Filter = keyof typeof FILTERS
export const FILTER_KEYS = Object.keys(FILTERS) as Filter[]
export const isFilter = (v: unknown): v is Filter => typeof v === 'string' && v in FILTERS

export const queryOf = (f: Filter): TraceQuery => {
  const q = FILTERS[f].q as { kind?: TraceQuery['kind']; since: number; minMs?: number }
  return { kind: q.kind, minMs: q.minMs, since: Date.now() - q.since * 3600_000, limit: 60 }
}

export const listOf = (f: Filter) => window.neurath.call<TraceSummary[]>('trace.list', queryOf(f))
export const statsOf = () => window.neurath.call<{ here: TraceStats; away: TraceStats | null }>('trace.stats')

export function warmTraces(): void {
  const saved = loadPersistent<string>('traces.filter', 'send')
  const f = isFilter(saved) ? saved : 'send'
  void warm(`trace.list:${f}`, () => listOf(f))
  void warm('trace.stats', statsOf)
}

