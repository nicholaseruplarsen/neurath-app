import type { IconName } from '@/components/icons'
import { SKY_NAV, type SkySection } from './skypilot'
import { updatePersistent } from './persist'
import type { FleetMachine } from '../../../shared/compute'

export type ComputeSection = 'machines' | 'market' | SkySection

export const COMPUTE_SECTION_KEY = 'compute.section'
const OLD_SKY_SECTION_KEY = 'neurath.skypilot.section'

export const COMPUTE_NAV: { group: string | null; items: { id: ComputeSection; label: string; icon: IconName; off?: string }[] }[] = [
  {
    group: null,
    items: [
      { id: 'overview', label: 'Overview', icon: 'overview' },
      { id: 'machines', label: 'Machines', icon: 'laptop' },
      { id: 'market', label: 'Market', icon: 'graph' }
    ]
  },
  ...SKY_NAV.filter((g) => g.group)
]

export const COMPUTE_SIDEBAR = COMPUTE_NAV.flatMap((g) => g.items).filter((i) => !i.off && i.id !== 'overview')

export const COMPUTE_SECTIONS: ComputeSection[] = COMPUTE_NAV.flatMap((g) => g.items.filter((i) => !i.off).map((i) => i.id))

try {
  const old = localStorage.getItem(OLD_SKY_SECTION_KEY)
  if (old !== null) {
    localStorage.removeItem(OLD_SKY_SECTION_KEY)
    if (COMPUTE_SECTIONS.includes(old as ComputeSection) && localStorage.getItem(`neurath.${COMPUTE_SECTION_KEY}`) === null) updatePersistent<ComputeSection>(COMPUTE_SECTION_KEY, 'overview', old as ComputeSection)
  }
} catch {
}

export const isSkySection = (s: ComputeSection): s is SkySection => s !== 'machines' && s !== 'market'

export function machineOrder(ms: FleetMachine[]): FleetMachine[] {
  const order: Record<string, number> = { 'in use': 0, 'partly in use': 1, available: 2 }
  return ms.slice().sort((a, b) => (a.kind === 'own' ? 0 : 1) - (b.kind === 'own' ? 0 : 1) || (order[a.state] ?? 3) - (order[b.state] ?? 3))
}

export function machineShape(m: FleetMachine): string {
  const gs = m.gpus ?? []
  return gs.length ? `${gs.length}× ${gs[0].name}` : `${m.count}× ${m.gpu}`
}

export function machinePrice(m: FleetMachine): string | null {
  return m.price == null ? null : m.price === 0 ? 'free' : `$${m.price < 0.1 ? m.price.toFixed(3) : m.price.toFixed(2)}/h${m.kind === 'own' ? ' power' : ''}`
}

export const sshCommand = (args: string[]): string => `ssh ${args.map((a) => (/^[\w@.:/=-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`)).join(' ')}`
