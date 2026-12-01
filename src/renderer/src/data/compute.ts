import { useCallback, useState } from 'react'
import type { Benchmark, BoardConfig, Fleet, HistoryPoint, LatestRow, Offer, Run, Workload } from '../../../shared/compute'
import { usePolled, warm, type Polled } from './polled'

export type { Benchmark, Best, BoardConfig, Fleet, FleetGpu, FleetMachine, HistoryPoint, LatestRow, Offer, Run, Workload } from '../../../shared/compute'

const ask = <T>(path: string, query?: Record<string, unknown>): Promise<T> =>
  window.neurath.call<T>('compute.board', path, query ?? {}).catch((e: unknown) => {
    throw new Error((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
  })

export const useBoardConfig = (): Polled<BoardConfig | null> => usePolled('compute.config', () => window.neurath.call<BoardConfig | null>('compute.config'), 10_000)

const boardKey = (on: boolean, path: string, query: Record<string, unknown> | null) => `compute.board:${on && query ? 'on' : 'off'}:${path}:${JSON.stringify(query ?? {})}`

export function useBoard<T>(on: boolean, path: string, query: Record<string, unknown> | null, everyMs: number): Polled<T | null> {
  const key = boardKey(on, path, query)
  return usePolled<T | null>(key, () => (on && query ? ask<T>(path, query) : Promise.resolve(null)), everyMs)
}

export const useFleet = (on: boolean) => useBoard<Fleet>(on, 'fleet', {}, 15_000)
export const useRuns = (on: boolean) => useBoard<Run[]>(on, 'runs', {}, 5 * 60_000)
export const useWorkloads = (on: boolean) => useBoard<Workload[]>(on, 'workloads', {}, 10 * 60_000)
export const useBenchmarks = (on: boolean) => useBoard<Record<string, Benchmark>>(on, 'benchmarks', {}, 10 * 60_000)
export interface OwnList {
  kwh_price?: number
  machines?: { name: string; ssh?: string[] }[]
  rented?: { name: string; ssh?: string[] }[]
}
export const useOwn = (on: boolean) => useBoard<OwnList>(on, 'own', {}, 10 * 60_000)
export const useLatest = (on: boolean) => useBoard<LatestRow[]>(on, 'latest', {}, 5 * 60_000)

interface Filters {
  workload: string
  minVram: string
  maxPrice: string
  gpus: string
  spot: boolean
  kwh: string
  text: string
  view: 'list' | 'grouped'
  days: string
}

const FILTERS_KEY = 'compute.filters'
const DEFAULT_FILTERS: Filters = { workload: 'balanced', minVram: '', maxPrice: '', gpus: '', spot: false, kwh: '', text: '', view: 'list', days: '30' }

function readStored<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return v ? { ...fallback, ...JSON.parse(v) } : fallback
  } catch {
    return fallback
  }
}

export function useFilters(): [Filters, (patch: Partial<Filters>) => void] {
  const [f, setF] = useState<Filters>(() => readStored(FILTERS_KEY, DEFAULT_FILTERS))
  const set = useCallback((patch: Partial<Filters>) => {
    setF((was) => {
      const next = { ...was, ...patch }
      try {
        localStorage.setItem(FILTERS_KEY, JSON.stringify(next))
      } catch {
      }
      return next
    })
  }, [])
  return [f, set]
}

export const bestQuery = (f: Filters): Record<string, unknown> => ({
  workload: f.workload || 'balanced',
  limit: 0,
  min_vram: f.minVram,
  max_price: f.maxPrice,
  gpus: f.gpus,
  kwh: f.kwh,
  spot: f.spot ? 1 : ''
})

const COLS_KEY = 'compute.columns'

export function useShownColumns(defaults: string[]): [Set<string>, (k: string, on: boolean) => void, () => void] {
  const [shown, setShown] = useState<Set<string>>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(COLS_KEY) ?? 'null')
      if (Array.isArray(v) && v.length) return new Set(v as string[])
    } catch {
    }
    return new Set(defaults)
  })
  const save = (s: Set<string>) => {
    try {
      localStorage.setItem(COLS_KEY, JSON.stringify([...s]))
    } catch {
    }
  }
  const toggle = (k: string, on: boolean) =>
    setShown((was) => {
      const next = new Set(was)
      if (on) next.add(k)
      else next.delete(k)
      save(next)
      return next
    })
  const reset = () => {
    const next = new Set(defaults)
    save(next)
    setShown(next)
  }
  return [shown, toggle, reset]
}

export const money = (x: number | null | undefined): string => (x == null ? '' : x === 0 ? 'free' : `$${x.toFixed(x < 1 ? 3 : 2)}`)

export const big = (x: number | null | undefined): string => (x == null ? '—' : x >= 1e6 ? `${(x / 1e6).toFixed(2)}M` : x >= 1e4 ? `${(x / 1e3).toFixed(0)}k` : x >= 100 ? x.toFixed(0) : x.toFixed(1))

export const tbs = (gbps: number): string => `${(gbps / 1000).toFixed(2)} TB/s`

export function ago(unixSeconds: number, now = Date.now()): string {
  const s = Math.max(0, Math.round(now / 1000 - unixSeconds))
  if (s < 60) return `${s} s ago`
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}

const isSpotTier = (tier: string): boolean => /spot|interrupt/.test(tier)

export function machineTone(state: string): 'success' | 'info' | 'neutral' | 'warning' {
  if (state === 'available') return 'success'
  if (state === 'in use' || state === 'partly in use') return 'info'
  if (state === 'offline') return 'neutral'
  return 'warning'
}

export function fleetSummary(fleet: Fleet): string {
  const ms = fleet.machines
  if (!ms.length) return 'No machines on the board'
  const rent = ms.filter((m) => m.kind === 'rent')
  const burn = rent.reduce((s, m) => s + (Number(m.price) || 0), 0)
  return [`${ms.filter((m) => m.state === 'available').length} available`, `${ms.filter((m) => /in use/.test(m.state)).length} in use`, rent.length ? `${rent.length} rented, $${burn.toFixed(2)}/h` : 'nothing rented'].join(' · ')
}

export const matchOffers = (rows: Offer[], text: string): Offer[] => {
  const t = text.trim().toLowerCase()
  return t ? rows.filter((r) => `${r.gpu} ${r.vendor}`.toLowerCase().includes(t)) : rows
}

export function groupOffers(rows: Offer[]): [string, Offer[]][] {
  const g = new Map<string, Offer[]>()
  for (const r of rows.slice().sort((a, b) => (b.value ?? Infinity) - (a.value ?? Infinity))) {
    const list = g.get(r.gpu) ?? []
    list.push(r)
    g.set(r.gpu, list)
  }
  return [...g]
}

export interface Series {
  label: string
  points: { t: number; y: number }[]
}

export function historySeries(points: HistoryPoint[], spot: boolean, gpus: string): Series[] {
  const by = new Map<string, Series>()
  for (const p of points) {
    if (isSpotTier(p.tier) !== spot || (gpus && String(p.gpus) !== gpus)) continue
    const label = `${p.vendor} · ${p.gpus}× · ${p.tier}`
    const s = by.get(label) ?? { label, points: [] }
    s.points.push({ t: p.ts * 1000, y: p.min_price })
    by.set(label, s)
  }
  return [...by.values()]
}

export const providersOf = (rows: LatestRow[], gpu: string, spot: boolean, gpus: string): LatestRow[] =>
  rows.filter((r) => r.gpu === gpu && isSpotTier(r.tier) === spot && (!gpus || String(r.gpus) === gpus)).sort((a, b) => a.min_price - b.min_price)

export const EXAMPLE_CONFIG = `{
  "board": "http://localhost:8787",
  "ssh": "devbox"
}`

export const SERIES_COLORS = ['var(--clay)', 'var(--info)', 'var(--success)', 'var(--merged)', 'var(--warning)', 'var(--text-2)', 'var(--g-code)', 'var(--danger)']

export function firstPicked(offers: Offer[], text: string): string | null {
  const sorted = matchOffers(offers, text)
    .slice()
    .sort((a, b) => (b.value ?? Infinity) - (a.value ?? Infinity))
  return sorted.find((r) => r.kind === 'rent')?.gpu ?? sorted[0]?.gpu ?? null
}

export async function warmCompute(): Promise<void> {
  const cfg = await warm('compute.config', () => window.neurath.call<BoardConfig | null>('compute.config'))
  if (!cfg?.board) return
  const get = <T>(path: string, query: Record<string, unknown>) => warm(boardKey(true, path, query), () => ask<T>(path, query))
  const f = readStored(FILTERS_KEY, DEFAULT_FILTERS)
  const [best] = await Promise.all([get<{ results: Offer[] }>('best', bestQuery(f)), get('fleet', {}), get('runs', {}), get('workloads', {}), get('own', {}), get('benchmarks', {}), get('latest', {})])
  const gpu = best ? firstPicked(best.results, f.text) : null
  if (gpu) await get('history', { gpu, days: f.days })
}
