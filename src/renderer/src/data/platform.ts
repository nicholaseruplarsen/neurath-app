import { usePolled } from './polled'
import type { PlatformCurve, PlatformStatus, RunCard } from '../../../shared/platform'

const call = <T,>(method: string, ...args: unknown[]) => window.neurath.call<T>(method, ...args)

const loadCard = (id: string) => () => (id ? call<RunCard | null>('platform.card', id) : Promise.resolve(null))

export const usePlatformStatus = () => usePolled<PlatformStatus | null>('platform.status', () => call('platform.status'), 30_000, false)
export const useCard = (id: string) => usePolled<RunCard | null>(`platform.card:${id}`, loadCard(id), 120_000, false)

export const useCurve = (run: string | null, metric: string) =>
  usePolled<PlatformCurve | null>(`platform.curve:${run}:${metric}`, () => (run ? call('platform.curve', run, metric) : Promise.resolve(null)), 120_000)

export function when(t: number | string | null | undefined): string {
  if (t === null || t === undefined || t === '') return '—'
  const d = typeof t === 'number' ? new Date(t < 1e12 ? t * 1000 : t) : new Date(t)
  return Number.isNaN(d.getTime()) ? String(t) : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function duration(a: number | null | undefined, b: number | null | undefined, wall?: number | null): string {
  const secs = (t: number) => (t > 1e12 ? t / 1000 : t)
  const s = wall ?? (a && b ? secs(b) - secs(a) : null)
  if (!s || s < 0) return '—'
  if (s < 90) return `${Math.round(s)} s`
  if (s < 5400) return `${Math.round(s / 60)} min`
  return `${(s / 3600).toFixed(1)} h`
}

export function num(v: unknown): string {
  if (typeof v !== 'number') return v === null || v === undefined ? '—' : String(v)
  if (!Number.isFinite(v)) return String(v)
  if (v !== 0 && (Math.abs(v) < 1e-3 || Math.abs(v) >= 1e6)) return v.toExponential(3)
  return String(Math.round(v * 10_000) / 10_000)
}

export const short = (s: string | null | undefined, n = 10) => (s ? (s.length > n ? s.slice(0, n) : s) : '—')

export function jsonValue(v: unknown): string {
  if (v === null || v === undefined) return '—'
  if (typeof v === 'string') return v
  if (typeof v === 'number') return num(v)
  return JSON.stringify(v)
}

export const titleOf = (run: { run_id: string; title: string }) => run.title.replace(new RegExp(`^${run.run_id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*`), '') || run.run_id

export const mlflowRunOf = (url: string | null | undefined) => url?.match(/\/runs\/([0-9a-f]+)/i)?.[1] ?? null

export function trackerIdOf(c: { links?: { mlflow_run_url?: string | null; mlflow_run_id?: string | null; [k: string]: unknown } | null }): string | null {
  const id = (typeof c.links?.tracker_run_id === 'string' ? c.links.tracker_run_id : null) ?? c.links?.mlflow_run_id ?? mlflowRunOf(c.links?.mlflow_run_url)
  return id && /^[0-9a-f]{8,64}$/i.test(id) ? id : null
}
