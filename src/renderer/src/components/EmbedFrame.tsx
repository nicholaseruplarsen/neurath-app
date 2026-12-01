import { useState, type ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { SideChatSplit } from '@/components/SideChat'
import { useInbox } from '@/data/inbox'
import { usePersistentState } from '@/data/persist'
import { useClosable } from '@/data/close-stack'
import { belowKey, closeChatInPane, gridKeys, openBelowInPane, openTaskInPane, type EmbedPane, type PickedTask } from '@/data/task-links'

export function EmbedFrame({ pane, name, show, children }: { pane: EmbedPane; name: string; show: boolean; children: ReactNode }) {
  const keys = gridKeys(pane)
  const [selected] = usePersistentState<string | null>(keys.selected, null)
  const [lastDocked] = usePersistentState<PickedTask | null>(keys.task, null)
  const [picking, setPicking] = useState(false)
  const [width, setWidth] = usePersistentState<number | null>(`${pane}.embed.width`, null)
  const [below] = usePersistentState<string | null>(belowKey(pane), null)
  const [belowShare, setBelowShare] = usePersistentState(`${pane}.embed.belowShare`, 0.5)
  useClosable(Boolean(show && picking && !selected), 'floating', 'chat picker', () => setPicking(false))
  const dock = (t: PickedTask) => {
    setPicking(false)
    openTaskInPane(t, false, pane)
  }
  return (
    <SideChatSplit here={show} className="screen-embed" chat={selected} name={name} width={width} setWidth={setWidth} onClose={() => closeChatInPane(pane)} onSwitch={(id) => openTaskInPane({ id, title: '', cwd: '' }, false, pane)} closeTitle={`Close the chat beside ${name} (Esc)`} below={{ chat: below, set: (id) => openBelowInPane(id, pane), share: belowShare, setShare: setBelowShare }}>
      <div className="screen-orch-main">{children}</div>
      {!selected && (
        <div className="embed-rail">
          <button
            type="button"
            className="icon-btn"
            aria-label="Open the side chat"
            aria-expanded={lastDocked ? undefined : picking}
            data-action="ui.openInPane"
            title={lastDocked ? `Open ${lastDocked.title} beside ${name}` : `Pick a chat to open beside ${name}`}
            onClick={() => (lastDocked ? dock(lastDocked) : setPicking((p) => !p))}
          >
            <Icon name="chat" size={15} />
          </button>
          {picking && <ChatPicker name={name} onPick={dock} />}
        </div>
      )}
    </SideChatSplit>
  )
}

export function ChatPicker({ name, onPick }: { name: string; onPick: (t: PickedTask) => void }) {
  const inbox = useInbox()
  const rows = (inbox?.rows ?? []).filter((r) => !r.archived).slice(0, 12)
  return (
    <div className="embed-picker" role="menu" aria-label={`Chat to open beside ${name}`}>
      <button type="button" role="menuitem" className="embed-picker-item" data-action="ui.openScreen" onClick={() => (window.location.hash = '/harness')} title={`Start one on the New chat screen, then dock it here from its Agents menu (Open in › Beside ${name})`}>
        <Icon name="plus" size={13} /> New chat…
      </button>
      {!inbox && <div className="embed-picker-note">Loading agents…</div>}
      {inbox && rows.length === 0 && <div className="embed-picker-note">No agents yet.</div>}
      {rows.map((r) => (
        <button key={r.id} type="button" role="menuitem" className="embed-picker-item" data-action="ui.openInPane" onClick={() => onPick({ id: r.id, title: r.name, cwd: r.cwd ?? '' })}>
          <span className="embed-picker-name">{r.name}</span>
          <span className="embed-picker-role">{r.role}</span>
        </button>
      ))}
    </div>
  )
}
