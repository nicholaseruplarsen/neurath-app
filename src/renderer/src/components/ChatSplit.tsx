import { useState, type CSSProperties, type ReactNode } from 'react'
import { SessionPanel } from '@/components/SessionPanel'
import { SplitResizer } from '@/components/PaneResizer'
import { usePersistentState } from '@/data/persist'
import { useSessionNamed } from '@/data/sessions'
import { openChatAt } from '@/data/jarvis'
import { useClosable } from '@/data/close-stack'
import { closeChatInPane, gridKeys, ipcMessage, openInCentre, type Pane, type PickedTask } from '@/data/task-links'

export function ChatSplit({ pane, children }: { pane: Pane; children: ReactNode }) {
  const keys = gridKeys(pane)
  const [selected] = usePersistentState<string | null>(keys.selected, null)
  const session = useSessionNamed('claude-code', selected) ?? undefined
  const [task] = usePersistentState<PickedTask | null>(keys.task, null)
  const [share, setShare] = usePersistentState('harness.panelShare', 0.5)
  const [topCollapsed, setTopCollapsed] = usePersistentState('harness.sidePane.topCollapsed', false)
  const [unfolded, setUnfolded] = useState(false)
  const [error, setError] = useState<{ id: string; message: string } | null>(null)
  const frame = (panel: ReactNode) => (
    <div className={`side-area${panel ? ' has-panel' : ''}${panel && topCollapsed ? ' top-collapsed' : ''}${panel && !topCollapsed && unfolded ? ' top-unfolding' : ''}`} style={{ '--hxl-panel-share': share } as CSSProperties}>
      {children}
      {panel}
    </div>
  )
  const fromTask = selected && task?.id === selected ? task : null
  useClosable(Boolean(selected && (session || fromTask)), 'pane', `${pane} side pane`, () => closeChatInPane(pane))
  if (!selected || (!session && !fromTask)) return frame(null)
  const title = session?.title ?? fromTask?.title ?? 'Chat'
  const cwd = session?.cwd ?? fromTask?.cwd ?? ''
  const openInChat = async () => {
    setError(null)
    try {
      if (fromTask?.home && !(await window.neurath.agent.chats()).some((c) => c.id === selected && c.archived)) return openChatAt(selected, fromTask.home.kind === 'jarvis' ? 'jarvis' : fromTask.home.scope, null)
      await openInCentre(selected, cwd)
    } catch (e) {
      setError({ id: selected, message: ipcMessage(e) })
    }
  }
  return frame(
    <>
      {!topCollapsed && <SplitResizer share={share} setShare={setShare} max={0.9} label="Resize the chat" />}
      <SessionPanel
        collapse={{ collapsed: topCollapsed, toggle: () => {
          setUnfolded(topCollapsed)
          setTopCollapsed(!topCollapsed)
        } }}
        key={selected}
        provider="claude-code"
        id={selected}
        title={title}
        box={session?.box}
        cwd={cwd}
        onClose={() => closeChatInPane(pane)}
        onOpenChat={() => void openInChat()}
        openError={error?.id === selected ? error.message : null}
      />
    </>
  )
}
