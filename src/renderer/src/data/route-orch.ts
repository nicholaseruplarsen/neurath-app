import { useEffect } from 'react'
import { usePersistentState } from './persist'
import { usePolled } from './polled'
import { useRoute, type Route } from './route'
import { useOrchestrator } from './orchestrator'
import { useScopedOrchestrator } from './orchestrators'
import { dockedKey, setScreenOrch, type OrchScope, type ScreenOrch } from './screen-orch'
import { WR_TAB_KEY } from './venture-tabs'

type OwnerRef = { scope: OrchScope } | { name: string }

const WR_TAB_OWNER: Record<string, OwnerRef> = {
  data: { name: 'Steward' },
  markets: { name: 'Ive' },
  forecast: { name: 'Ive' },
  proof: { name: 'Ive' },
  applications: { scope: 'venture' },
  qa: { scope: 'venture' }
}

const ROUTE_OWNER: Partial<Record<Route, OwnerRef>> = {
  compute: { scope: 'compute' },
  notes: { scope: 'research' },
  runs: { scope: 'research' },
  graph: { scope: 'research' },
  notebooks: { scope: 'research' },
  tracker: { scope: 'research' },
  companies: { name: 'Gridex' },
  gridex: { name: 'Gridex' },
  life: { name: 'Jarvis' },
  learn: { name: 'Lab' },
  paper: { name: 'Lab' },
  harness: { name: 'Harness' },
  overview: { name: 'Harness' },
  status: { name: 'Jarvis' },
  conversations: { name: 'Harness' },
  projects: { name: 'Harness' },
  files: { name: 'Harness' },
  releases: { name: 'Harness' },
  tools: { name: 'Harness' },
  machines: { name: 'Harness' },
  architecture: { name: 'Harness' },
  skills: { name: 'Harness' },
  traces: { name: 'Harness' },
  discover: { name: 'Harness' },
  org: { name: 'Harness' },
  team: { name: 'Harness' }
}

export function ownerFor(route: Route, wrTab: string): OwnerRef | null {
  if (route === 'wr-overview') return WR_TAB_OWNER[wrTab] ?? WR_TAB_OWNER.data
  return ROUTE_OWNER[route] ?? null
}

export const orchScopeFor = (route: Route, wrTab = 'data'): OrchScope | null => {
  const o = ownerFor(route, wrTab)
  return o && 'scope' in o ? o.scope : null
}

export const OWNER_NAMES = [...new Set([...Object.values(WR_TAB_OWNER), ...Object.values(ROUTE_OWNER)].flatMap((o) => (o && 'name' in o ? [o.name] : [])))].sort()

const FALLBACK_NAME: Record<OrchScope, string> = { venture: 'Venture', compute: 'Compute', research: 'Scholar' }

type Owner = { id: string; name?: string } | null

export function screenOrchFor(route: Route, wrTab: string, owners: Record<OrchScope, Owner>, docked: Record<OrchScope, boolean>, byName: Record<string, string>): ScreenOrch | null {
  const ref = ownerFor(route, wrTab)
  if (!ref) return null
  if ('name' in ref) return byName[ref.name] ? { scope: null, id: byName[ref.name], name: ref.name, docked: false } : null
  const o = owners[ref.scope]
  if (!o) return null
  return { scope: ref.scope, id: o.id, name: ref.scope === 'research' ? (o.name ?? FALLBACK_NAME.research) : FALLBACK_NAME[ref.scope], docked: docked[ref.scope] }
}

export function useRouteOrch(): void {
  const [loc] = useRoute()
  const [wrTab] = usePersistentState<string>(WR_TAB_KEY, 'data')
  const venture = useOrchestrator().value ?? null
  const compute = useScopedOrchestrator('compute').value ?? null
  const research = useScopedOrchestrator('research').value ?? null
  const byName = usePolled<Record<string, string>>('agents.byName', () => window.neurath.call<Record<string, string>>('agents.byName', OWNER_NAMES), 60_000).value ?? {}
  const [wd] = usePersistentState(dockedKey('venture'), false)
  const [cd] = usePersistentState(dockedKey('compute'), false)
  const [rd] = usePersistentState(dockedKey('research'), false)
  const o = screenOrchFor(loc.route, wrTab, { venture, compute, research }, { venture: wd, compute: cd, research: rd }, byName)
  useEffect(() => setScreenOrch(o), [o?.scope, o?.id, o?.name, o?.docked]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => setScreenOrch(null), [])
}
