import type { ReactNode } from 'react'
import { OrchScreen } from '@/components/OrchScreen'
import { useScopedOrchestrator } from '@/data/orchestrators'
import type { Route } from '@/data/route'

export function ResearchOrch({ route, children }: { route: Route; children: ReactNode }) {
  const orch = useScopedOrchestrator('research')
  return (
    <OrchScreen
      className="screen"
      scope="research"
      route={route}
      orch={orch.value?.id ?? null}
      name={orch.value?.name ?? 'Scholar'}
      icon="flask"
      intro="Write anything about the research here: a track to open, an experiment to run, a result to check. Scholar owns Research, with Analyst (Venture), Seer and Lab as his research leads, and routes it to the right one."
    >
      {children}
    </OrchScreen>
  )
}
