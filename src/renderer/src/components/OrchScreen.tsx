import { type ReactNode } from 'react'
import { type IconName } from '@/components/icons'
import { SideChatSplit } from '@/components/SideChat'
import { usePersistentState } from '@/data/persist'
import { useRoute, type Route } from '@/data/route'
import { belowOrchKey, belowShareOrchKey, dockOrch, dockedKey, orchWidthKey, type OrchScope } from '@/data/screen-orch'

export function OrchScreen({ scope, route, orch, name, className, children }: { scope: OrchScope; route: Route; orch: string | null; name: string; icon: IconName; intro: string; className: string; children: ReactNode }) {
  const [loc] = useRoute()
  const here = loc.route === route
  const [docked] = usePersistentState(dockedKey(scope), false)
  const [width, setWidth] = usePersistentState<number | null>(orchWidthKey(scope), null)
  const [below, setBelow] = usePersistentState<string | null>(belowOrchKey(scope), null)
  const [belowShare, setBelowShare] = usePersistentState(belowShareOrchKey(scope), 0.5)
  const side = docked && orch ? orch : null
  return (
    <SideChatSplit here={here} className={className} chat={side} name={name} width={width} setWidth={setWidth} onClose={() => dockOrch(scope, false)} closeTitle={`Hide ${name}’s chat (the ${name} pill or ⌘U brings it back)`} below={{ chat: below, set: setBelow, share: belowShare, setShare: setBelowShare }}>
      {children}
    </SideChatSplit>
  )
}
