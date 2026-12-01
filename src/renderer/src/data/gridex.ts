import type { FloorDay, GridexHealth, GridexPath, GridexUnit, MarketPoint, RatioView } from '../../../shared/gridex'
import { usePolled, type Polled } from './polled'

export const GRIDEX_UNIT_KEY = 'gridex.unit'
export const GRIDEX_METAL_KEY = 'gridex.metal'
export const GRIDEX_SPAN_KEY = 'gridex.span'

const ask = <T>(path: GridexPath, unit?: string | null): Promise<T> =>
  window.neurath.call<T>('gridex.api', path, unit ?? null).catch((e: unknown) => {
    throw new Error((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
  })

const useUnitPath = <T>(path: GridexPath, unit: string | null, everyMs: number): Polled<T | null> =>
  usePolled<T | null>(`gridex:${path}:${unit ?? ''}`, () => (unit ? ask<T>(path, unit) : Promise.resolve(null)), everyMs)

export const useGridexHealth = () => usePolled<GridexHealth | null>('gridex:health', () => ask<GridexHealth | null>('health'), 15_000, false)
export const useGridexUnits = () => usePolled<GridexUnit[] | null>('gridex:units', () => ask<GridexUnit[] | null>('units'), 5 * 60_000)
export const useFloor = (unit: string | null) => useUnitPath<FloorDay[]>('floor', unit, 5 * 60_000)
export const useMarket = (unit: string | null) => useUnitPath<MarketPoint[]>('market', unit, 5 * 60_000)
export const useRatio = (unit: string | null) => useUnitPath<RatioView>('ratio', unit, 5 * 60_000)
export const useLeadTime = (unit: string | null) => useUnitPath<unknown>('lead_time', unit, 5 * 60_000)

export const openSource = (url: string | null | undefined): void => {
  if (url && /^https?:\/\//.test(url)) window.open(url, '_blank', 'noopener')
}
