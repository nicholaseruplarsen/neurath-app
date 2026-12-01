import { loadPersistent } from './persist'
import { warmCompute } from './compute'
import { warmCode } from './code-graph'
import { warmHistory } from './history-read'
import { warmTraces } from './traces'
import { SPEED_RANGE_KEY, prefetchSpeed, type SpeedRange } from './speed'
import { STATS_RANGE_KEY, prefetchStats } from './usage-stats'
import { PERIODS } from './machines'
import { ARCH_PERIODS } from './architecture'

const call = (method: string, ...args: unknown[]) => void window.neurath.call(method, ...args).catch(() => undefined)
const msOf = (periods: readonly { id: string; ms: number }[], key: string, fallback: string) => {
  const id = loadPersistent<string>(key, fallback)
  return periods.find((p) => p.id === id)?.ms ?? periods[0].ms
}

const WARMERS: Record<string, () => void> = {
  compute: () => void warmCompute(),
  learn: () => call('lessons.status'),
  machines: () => call('machines.view', msOf(PERIODS, 'machines.period', '24h')),
  architecture: () => call('architecture.view', msOf(ARCH_PERIODS, 'architecture.period', '24h')),
  companies: () => call('companies.view'),
  'wr-overview': () => call('venture.view'),
  notes: () => call('research.view'),
  team: () => call('team.view'),
  life: () => {
    call('life.view')
    call('life.dashboard')
  },
  tools: () => call('tools.view'),
  releases: () => call('releases.view', false, 0, 1000, true),
  history: warmHistory,
  code: warmCode,
  speed: () => {
    warmTraces()
    prefetchSpeed(loadPersistent<SpeedRange>(SPEED_RANGE_KEY, '7d'))
  },
  stats: () => prefetchStats(loadPersistent<SpeedRange>(STATS_RANGE_KEY, '7d')),
  diagram: () => call('diagram.view')
}

const lastWarm = new Map<string, number>()

export function warmTab(id: string): void {
  const run = WARMERS[id]
  if (!run) return
  const now = Date.now()
  if (now - (lastWarm.get(id) ?? 0) < 1000) return
  lastWarm.set(id, now)
  run()
}
