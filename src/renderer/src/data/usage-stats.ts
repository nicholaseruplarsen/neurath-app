import type { SpeedRange } from '../../../shared/speed'
import type { StatsView } from '../../../shared/usage-stats'
import { prefetch, usePolled, type Polled } from './polled'

export type { StatsView }

export interface StatsAnswer {
  view: StatsView | null
  reading: { done: number; total: number } | null
  missing?: boolean
}

const load = (range: SpeedRange) => () =>
  window.neurath.call<StatsAnswer | null>('stats.view', range).catch((e: Error): StatsAnswer => {
    if (/unknown backend method stats\.view/.test(String(e?.message ?? e))) return { view: null, reading: null, missing: true }
    throw e
  })

export function useStats(range: SpeedRange): Polled<StatsAnswer | null> {
  return usePolled(`stats.view:${range}`, load(range), (v) => (v?.missing ? 15_000 : !v?.view || v.view.stale ? 1000 : 30_000))
}

export const prefetchStats = (range: SpeedRange) => prefetch(`stats.view:${range}`, load(range))

export const STATS_RANGE_KEY = 'stats.range'
export const STATS_BREAKDOWN_KEY = 'stats.breakdown'

export type Breakdown = 'agent' | 'group' | 'model' | 'task' | 'chat'
export const BREAKDOWNS: { id: Breakdown; label: string; about: string }[] = [
  { id: 'agent', label: 'Agent', about: 'By the agent each chat is (its name in Neurath, else the session’s title)' },
  { id: 'group', label: 'Group', about: 'By the orchestrator a task works for, or the project folder of a session Neurath didn’t start' },
  { id: 'model', label: 'Model', about: 'By model, at its own list price' },
  { id: 'task', label: 'Task', about: 'By task worktree (its branch)' },
  { id: 'chat', label: 'Chat', about: 'The costliest single chats' }
]
export const isBreakdown = (v: unknown): v is Breakdown => BREAKDOWNS.some((b) => b.id === v)

export function usd(n: number): string {
  if (n >= 10_000) return `$${Math.round(n / 1000)}k`
  if (n >= 1000) return `$${(n / 1000).toFixed(1)}k`
  if (n >= 100) return `$${Math.round(n)}`
  if (n >= 1) return `$${n.toFixed(2)}`
  return n > 0 ? `$${n.toFixed(2)}` : '$0'
}

export function big(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 10_000) return `${Math.round(n / 1000)}k`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(Math.round(n))
}

export const percent = (share: number) => `${Math.round(share * 100)}%`

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function wordsLike(n: number): string | null {
  if (n >= 90_000) return `about ${(n / 90_000).toFixed(1)} novels`
  if (n >= 2_000) return `about ${Math.round(n / 300)} pages`
  return null
}

export const STATS_BUCKET: Record<SpeedRange, string> = { '1h': 'per 5 minutes', '4h': 'per 15 minutes', '24h': 'by hour', '7d': 'by day', all: 'by week' }

export function bucketLabel(start: number, range: SpeedRange, i: number, n: number): { label: string; title: string } {
  const time = new Date(start).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  const date = new Date(start).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  const short = range === '7d' ? new Date(start).toLocaleDateString(undefined, { weekday: 'short' }) : range === 'all' ? date : time
  const title = range === 'all' ? `Week of ${new Date(start).toLocaleDateString()}` : range === '7d' ? new Date(start).toLocaleDateString() : `${new Date(start).toLocaleDateString()} ${time}`
  const every = Math.ceil(n / 8)
  return { label: (n - 1 - i) % every === 0 ? short : '', title }
}
