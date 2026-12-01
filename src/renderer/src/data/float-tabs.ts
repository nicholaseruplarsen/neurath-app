import { usePolled } from './polled'
import { loadChats } from './chats'
import { useCoordinators } from './tasks'
import { usePersistentState } from './persist'
import { CHATS_POLL_MS } from './poll-plan'
import { harnessTarget, type FloatState, type FloatTarget } from './floating-chat'
import { TABS_INITIAL, activeTab, setHarnessAlias, tabsKey, tidy, useChatTabs, type ChatTab, type ChatTabs, type TabsState } from './chat-tabs'

export interface FloatTabs {
  tabs: ChatTabs
  target: FloatTarget | null
  harness: boolean
  harnessId: string | null
}

export function useFloatTabs(pin: string | null, onEmpty: () => void, main?: { state: FloatState; update: (change: Partial<FloatState>) => void }): FloatTabs {
  const coordinators = useCoordinators()
  const { value: chats } = usePolled('agent.chats', loadChats, CHATS_POLL_MS)
  const home = harnessTarget(coordinators ?? null, chats)
  setHarnessAlias(home?.id ?? null)
  const surface = pin ? `float:${pin}` : 'float'
  const [stored] = usePersistentState<TabsState>(tabsKey(surface), TABS_INITIAL)
  const own: ChatTab | null = pin ? { provider: chats?.find((c) => c.id === pin)?.provider ?? 'claude-code', id: pin } : null
  const current: ChatTab | null = pin ? (activeTab(tidy(stored)) ?? own) : main?.state.harness ? 'harness' : (main?.state.target ?? null)
  const tabs = useChatTabs(
    surface,
    current,
    (t) => main?.update(t === 'harness' ? { harness: true, task: null } : { target: t, harness: false, pinned: false, task: null }),
    onEmpty
  )
  return { tabs, target: current === 'harness' ? home : current, harness: current === 'harness', harnessId: home?.id ?? null }
}
