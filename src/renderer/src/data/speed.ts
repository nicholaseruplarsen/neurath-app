import { useCallback } from 'react'
import { median } from '../../../shared/stats'
import { LOOP_METRICS, toMergeTimes, type LoopMetric, type SpeedRange, type SpeedReview, type SpeedView, type SpendKind } from '../../../shared/speed'
import { prefetch, usePolled, type Polled } from './polled'
import { closeChatInPane, gridKeys, openTaskInPane, type Pane, type PickedTask } from './task-links'
import { loadPersistent } from './persist'
import { JUDGES } from '../../../shared/judge'

export type { SpeedRange, SpeedReview, SpeedView, SpendKind }

const SHARED_VIEW_MS = 25_000
const sharedViews = new Map<SpeedRange, { at: number; answer: Promise<SpeedView | null> }>()
const settled = (v: SpeedView | null) => !!v && !v.stale && !v.reviews.some((r) => r.state === 'running')

const loadView = (range: SpeedRange) => () => {
  const kept = sharedViews.get(range)
  if (kept && Date.now() - kept.at < SHARED_VIEW_MS) return kept.answer
  const answer = window.neurath.call<SpeedView | null>('speed.view', range)
  sharedViews.set(range, { at: Date.now(), answer })
  answer.then(
    (v) => !settled(v) && sharedViews.get(range)?.answer === answer && sharedViews.delete(range),
    () => sharedViews.get(range)?.answer === answer && sharedViews.delete(range)
  )
  return answer
}

export function useSpeed(range: SpeedRange): Polled<SpeedView | null> {
  const polled = usePolled(`speed.view:${range}`, loadView(range), (v) => (v?.reviews.some((r) => r.state === 'running') ? 2000 : v?.stale ? 5000 : 30_000))
  const { reload } = polled
  const fresh = useCallback(() => {
    sharedViews.delete(range)
    return reload()
  }, [range, reload])
  return { ...polled, reload: fresh }
}

export const prefetchSpeed = (range: SpeedRange) => prefetch(`speed.view:${range}`, loadView(range))

export const SPEED_RANGE_KEY = 'speed.range'

export const RANGE_LABEL: Record<SpeedRange, { short: string; long: string }> = {
  '1h': { short: '1h', long: 'the last hour' },
  '4h': { short: '4h', long: 'the last 4 hours' },
  '24h': { short: '24h', long: 'the last 24 hours' },
  '7d': { short: '7d', long: 'the last 7 days' },
  all: { short: 'All', long: 'all time' }
}

export async function openSpeedChat(pane: Pane): Promise<void> {
  await toggleSpeedChat(pane, true)
}

export const speedChatShown = (task: PickedTask | null, selected: string | null) => !!task && task.id === selected && task.title === JUDGES.speed.name

export async function toggleSpeedChat(pane: Pane, open?: boolean): Promise<{ open: boolean }> {
  const keys = gridKeys(pane)
  const shown = speedChatShown(loadPersistent<PickedTask | null>(keys.task, null), loadPersistent<string | null>(keys.selected, null))
  if (open === false || (open === undefined && shown)) {
    if (shown) closeChatInPane(pane)
    return { open: false }
  }
  const { id, cwd } = await window.neurath.call<{ id: string; cwd: string }>('speed.chat')
  openTaskInPane({ id, title: JUDGES.speed.name, cwd }, false, pane)
  return { open: true }
}

export const setSpeedLoop = (on: boolean) => window.neurath.call<boolean>('speed.setLoop', on)

export function loopValue(m: LoopMetric, v: number | null): string {
  if (v === null) return 'n/a'
  return LOOP_METRICS[m].unit === '%' ? `${Math.round(v)}%` : span(v)
}

export const startReview = () => window.neurath.call<SpeedReview | null>('speed.review')
export const setAutoReview = (on: boolean) => window.neurath.call<boolean>('speed.setAuto', on)
export const setActOnReview = (on: boolean) => window.neurath.call<boolean>('speed.setAct', on)

export const SPEND_LABEL: Record<SpendKind, string> = {
  model: 'Model',
  ci: 'Waiting on CI',
  ship: 'Shipping',
  test: 'Tests',
  build: 'Build and typecheck',
  agent: 'Subagents',
  git: 'Git and PRs',
  read: 'Reading code',
  edit: 'Editing',
  editTest: 'Edit, then test',
  other: 'Other tools'
}

export function span(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`
  if (ms < 3600_000) return `${(ms / 60_000).toFixed(1)}m`
  return `${(ms / 3600_000).toFixed(1)}h`
}

export function count(n: number): string {
  if (n < 1000) return String(Math.round(n))
  if (n < 10_000) return `${(n / 1000).toFixed(1)}k`
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`
  return `${(n / 1_000_000).toFixed(1)}M`
}

export interface Bucket {
  start: number
  merged: number
  medianMs: number | null
  label: string
  title: string
}

const MIN = 60_000

export const BUCKET_NAME: Record<SpeedRange, string> = { '1h': 'per 5 minutes', '4h': 'per 15 minutes', '24h': 'by hour', '7d': 'by day', all: 'by week' }

const STEPS: Partial<Record<SpeedRange, [number, number]>> = { '1h': [5, 12], '4h': [15, 16], '24h': [60, 24] }

const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0)
const addDays = (t: number, n: number) => new Date(t).setDate(new Date(t).getDate() + n)
const monday = (t: number) => addDays(midnight(t), -((new Date(t).getDay() + 6) % 7))

function starts(range: SpeedRange, since: number, now: number): number[] {
  const steps = STEPS[range]
  if (steps) {
    const [minutes, n] = steps
    const m = new Date(now).getMinutes()
    const last = new Date(now).setMinutes(m - (m % Math.min(minutes, 60)), 0, 0)
    return Array.from({ length: n }, (_, i) => last - (n - 1 - i) * minutes * MIN)
  }
  if (range === 'all') {
    const out: number[] = []
    for (let w = monday(Math.min(since, now)); w <= now; w = addDays(w, 7)) out.push(w)
    return out
  }
  return Array.from({ length: 7 }, (_, i) => addDays(midnight(now), i - 6))
}

export function buckets(accepted: { mergedAt: string; ms: number | null }[], range: SpeedRange, since: number, now = Date.now()): Bucket[] {
  const at = starts(range, since, now)
  const every = Math.ceil(at.length / 8)
  const time = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  const date = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return at.map((start, i) => {
    const end = at[i + 1] ?? Infinity
    const inside = accepted.filter((a) => {
      const t = Date.parse(a.mergedAt)
      return t >= start && t < end
    })
    const label = STEPS[range] ? time(start) : range === '7d' ? new Date(start).toLocaleDateString(undefined, { weekday: 'short' }) : date(start)
    const title = STEPS[range] ? `${new Date(start).toLocaleDateString()} ${time(start)}` : range === 'all' ? `Week of ${new Date(start).toLocaleDateString()}` : new Date(start).toLocaleDateString()
    return { start, merged: inside.length, medianMs: median(toMergeTimes(inside)), label: (at.length - 1 - i) % every === 0 ? label : '', title }
  })
}
