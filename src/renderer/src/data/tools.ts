import type { ToolCalls, ToolSort, ToolSummary, ToolsList } from '../../../shared/tool-stats'
import { updatePersistent } from './persist'
import { usePolled, type Polled } from './polled'

export type ToolRow = ToolSummary
export type ToolsView = ToolsList
export type { ToolCalls, ToolSort }

export function useToolCalls(tool: ToolRow): Polled<ToolCalls | null> {
  return usePolled(
    `tools.calls:${tool.name}`,
    () =>
      window.neurath.call<ToolCalls | null>('tools.calls', tool.name).catch((e: Error) => {
        const fromOldBackendRow = tool as Partial<ToolCalls>
        if (/unknown backend method tools\.calls/i.test(String(e?.message ?? e)) && fromOldBackendRow.agents) return { agents: fromOldBackendRow.agents, methods: fromOldBackendRow.methods ?? [], slowest: fromOldBackendRow.slowest ?? [] }
        throw e
      }),
    30_000
  )
}

export const TOOLS_OPEN_KEY = 'tools.open'
export const TOOLS_SORT_KEY = 'tools.sort'
export const TOOLS_LIST_WIDTH_KEY = 'tools.listWidth'

export interface ToolsAnswer {
  view: ToolsView | null
  missing?: boolean
}

const load = () =>
  window.neurath.call<ToolsView | null>('tools.view').then(
    (view): ToolsAnswer => ({ view }),
    (e: Error): ToolsAnswer => {
      if (/unknown backend method tools\.view/i.test(String(e?.message ?? e))) return { view: null, missing: true }
      throw e
    }
  )

export function useTools(): Polled<ToolsAnswer> {
  return usePolled('tools.view', load, (v) => (v?.missing ? 15_000 : v?.view?.reading ? 1000 : 30_000))
}

export function openTool(name?: string | null): void {
  if (name) updatePersistent<string | null>(TOOLS_OPEN_KEY, null, name)
  window.location.hash = '/tools'
}

const NEURATH = 'mcp__neurath__'
export const neurathTool = (name: string | undefined): string | null => (name?.startsWith(NEURATH) ? name.slice(NEURATH.length) : null)

export const failRate = (t: { errors: number; total: number; unanswered: number }): number => {
  const answered = t.total - t.unanswered
  return answered > 0 ? t.errors / answered : 0
}

export function sortTools(rows: ToolRow[], sort: ToolSort): ToolRow[] {
  const by: Record<ToolSort, (a: ToolRow, b: ToolRow) => number> = {
    calls: (a, b) => b.total - a.total || b.week - a.week,
    failures: (a, b) => failRate(b) - failRate(a) || b.errors - a.errors || b.total - a.total,
    slowness: (a, b) => (b.p95 ?? -1) - (a.p95 ?? -1) || (b.p50 ?? -1) - (a.p50 ?? -1)
  }
  return [...rows].sort((a, b) => by[sort](a, b) || a.name.localeCompare(b.name))
}

export function ms(v: number | null): string {
  if (v === null) return '—'
  if (v < 1000) return `${Math.round(v)} ms`
  if (v < 60_000) return `${(v / 1000).toFixed(v < 10_000 ? 1 : 0)} s`
  return `${Math.floor(v / 60_000)}m ${String(Math.round((v % 60_000) / 1000)).padStart(2, '0')}s`
}

export function since(at: number | null, now = Date.now()): string {
  if (at === null) return 'never'
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86_400)}d ago`
}
