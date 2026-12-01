import { ARCH_NODES, type ArchNode, type ArchView } from '../../../shared/architecture'
import { usePolled } from './polled'

export const ARCH_PERIODS = [
  { id: '24h', label: '24 h', ms: 24 * 3_600_000 },
  { id: '7d', label: '7 days', ms: 7 * 24 * 3_600_000 }
] as const
export type ArchPeriodId = (typeof ARCH_PERIODS)[number]['id']

export function useArchitecture(period: ArchPeriodId) {
  const ms = ARCH_PERIODS.find((p) => p.id === period)?.ms ?? ARCH_PERIODS[0].ms
  return usePolled<ArchView | null>(`architecture:${period}`, () => window.neurath.call('architecture.view', ms) as Promise<ArchView | null>, 60_000)
}

export const nodeOf = (id: string): ArchNode | undefined => ARCH_NODES.find((n) => n.id === id)

export const chipWidth = (text: string) => Math.max(52, 16 + 7.4 * text.length)
