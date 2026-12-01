import { usePolled } from './polled'
import { NOTES_OPEN_KEY } from './notes'
import { updatePersistent } from './persist'
import type { TrackerArtifacts, TrackerCurves, TrackerOverview, TrackerRun, TrackerRuns, TrackerTree } from '../../../shared/tracker'

export const TRACKER_SELECTION_KEY = 'tracker.selection'
export const TRACKER_VIEW_KEY = 'tracker.view'
export const TRACKER_HIDDEN_KEY = 'tracker.showHidden'
export const TRACKER_LIST_WIDTH_KEY = 'tracker.listWidth'
export const TRACKER_OPEN_KEY = 'tracker.open'
export const TRACKER_QUERY_KEY = 'tracker.query'
export const TRACKER_RUN_QUERY_KEY = 'tracker.runQuery'
export const TRACKER_PICKED_KEY = 'tracker.picked'
export const TRACKER_COLUMNS_KEY = 'tracker.columns'
export const TRACKER_SORT_KEY = 'tracker.sort'
export const TRACKER_FOLDED_KEY = 'tracker.folded'
export const TRACKER_CHART_QUERY_KEY = 'tracker.chartQuery'

const call = <T,>(method: string, ...args: unknown[]) => window.neurath.call<T>(method, ...args)

export const useTrackerTree = () => usePolled<TrackerTree | null>('tracker.tree', () => call('tracker.tree'), 15_000)

export const useTrackerRuns = (selection: string | null, columns: string[] | null) =>
  usePolled<TrackerRuns | null>(`tracker.runs:${selection}:${columns?.join('|') ?? ''}`, () => (selection ? call('tracker.runs', selection, columns) : Promise.resolve(null)), 15_000)

export const useTrackerRun = (id: string | null) => usePolled<TrackerRun | null>(`tracker.run:${id}`, () => (id ? call('tracker.run', id) : Promise.resolve(null)), 15_000)

export const TRACKER_OVERVIEW_OPEN_KEY = 'tracker.overviewOpen'
export const TRACKER_OVERVIEW_METRICS_KEY = 'tracker.overviewMetrics'
export const TRACKER_OVERVIEW_BY_KEY = 'tracker.overviewBy'

export const useTrackerOverview = (selection: string, keys: string[] | null, on: boolean) =>
  usePolled<TrackerOverview | null>(`tracker.overview:${selection}:${keys?.join('|') ?? ''}`, () => (on ? call('tracker.overview', selection, keys) : Promise.resolve(null)), 20_000)

export const useTrackerCurves = (ids: string[], keys: string[]) =>
  usePolled<TrackerCurves | null>(`tracker.curves:${ids.join(',')}:${keys.join('|')}`, () => (ids.length && keys.length ? call('tracker.curves', ids, keys) : Promise.resolve({})), 20_000)

export type ManyRun = TrackerRun | { id: string; error: string }

export const useTrackerMany = (ids: string[]) => usePolled<ManyRun[] | null>(`tracker.many:${ids.join(',')}`, () => (ids.length ? call('tracker.many', ids) : Promise.resolve([])), 15_000)

export const useRunPosts = (id: string | null) =>
  usePolled<{ id: string; title: string }[] | null>(`tracker.posts:${id}`, () => (id ? call<{ id: string; title: string }[]>('kb.search', id, 20).then((hits) => (hits ?? []).map((h) => ({ id: h.id, title: h.title }))) : Promise.resolve(null)), 60_000)

export function metricMatcher(patterns: string[]): (key: string) => boolean {
  const res = patterns.map((p) => new RegExp(`^${p.trim().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/<[^>]*>/g, '[^/]+').replace(/\*/g, '.*')}$`))
  return (key) => res.some((r) => r.test(key))
}

export const useTrackerArtifacts = (id: string | null) =>
  usePolled<TrackerArtifacts | null>(`tracker.artifacts:${id}`, () => (id ? call('tracker.artifacts', id) : Promise.resolve(null)), 120_000, false)

export const SERIES = ['var(--info)', 'var(--clay)', 'var(--success)', 'var(--warning)', 'var(--merged)', 'var(--danger)', 'var(--text-2)']
export const colorOf = (i: number) => SERIES[i % SERIES.length]

export const columnLabel = (c: string) => c.slice(2)

export function ago(t: number | null | undefined, now = Date.now()): string {
  if (!t) return ''
  const s = Math.max(0, (now - t) / 1000)
  if (s < 90) return `${Math.round(s)} s`
  if (s < 5400) return `${Math.round(s / 60)} min`
  if (s < 129_600) return `${Math.round(s / 3600)} h`
  return `${Math.round(s / 86_400)} d`
}

export const HIDDEN_LABEL: Record<string, string> = {
  failed: 'failed',
  empty: 'no metrics',
  smoke: 'smoke',
  test: 'test',
  withdrawn: 'withdrawn',
  ledger: 'ledger mirror',
  deleted: 'deleted'
}

export function openTrackerRun(id: string): void {
  window.location.hash = `#/tracker/${id}`
}

export function openPost(post: string): void {
  updatePersistent<string | null>(NOTES_OPEN_KEY, null, post)
  window.location.hash = `/notes/${post}`
}
