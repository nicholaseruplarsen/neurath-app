import type { IconName } from '@/components/icons'
import type { Route } from '@/data/route'
import { WR_TAB_INFO, WR_TAB_KEY, WR_TABS } from '@/data/venture-tabs'
import { COMPUTE_NAV, COMPUTE_SECTION_KEY } from '@/data/compute-home'
import { LIFE_VIEW_KEY } from '@/data/life'

export type SubTab = { id: string; label: string; icon: IconName; title?: string; off?: string }
export type SubTabs = { kind: 'route'; items: SubTab[] } | { kind: 'key'; key: string; fallback: string; items: SubTab[] }

export const RESEARCH_TABS: SubTab[] = [
  { id: 'notes', label: 'Notes', icon: 'book', title: 'Research notes: every top-level Notes post (a track), with its runs, metric charts, validators and each idea’s evidence' },
  { id: 'tracker', label: 'Experiments', icon: 'activity', title: 'Every run by project and track: runs table, curves compared across runs, params, and for platform runs their gates, predicted vs observed, logs and checkpoints' },
  { id: 'graph', label: 'Runlog', icon: 'graph', title: 'Runlog: the experiment graph, Beliefs and Theories' },
  { id: 'notebooks', label: 'Notebooks', icon: 'code', title: 'marimo notebooks on devbox, from each project repo’s notebooks/ folder; agents co-edit them with marimo pair' }
]

export const LIFE_TABS: SubTab[] = [
  { id: 'dashboard', label: 'Dashboard', icon: 'gauge', title: 'Daily metrics with 7- and 30-day trends and the daily read' },
  { id: 'search', label: 'Search', icon: 'search', title: 'Search liked and bookmarked tweets' }
]

export const NAV_SUBTABS: Partial<Record<Route, SubTabs>> = {
  'wr-overview': { kind: 'key', key: WR_TAB_KEY, fallback: 'data', items: WR_TABS.map((t) => ({ id: t, ...WR_TAB_INFO[t] })) },
  notes: { kind: 'route', items: RESEARCH_TABS },
  life: { kind: 'key', key: LIFE_VIEW_KEY, fallback: 'dashboard', items: LIFE_TABS },
  compute: { kind: 'key', key: COMPUTE_SECTION_KEY, fallback: 'overview', items: COMPUTE_NAV.flatMap((g) => g.items) }
}

export function currentSub(s: SubTabs, route: Route, stored: string | undefined): string {
  if (s.kind === 'route') return route === 'runs' ? 'tracker' : route
  return s.items.some((i) => i.id === stored && !i.off) ? (stored as string) : s.fallback
}
