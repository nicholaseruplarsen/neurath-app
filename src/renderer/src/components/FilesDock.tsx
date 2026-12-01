import { useState } from 'react'
import { Icon } from '@/components/icons'
import { ContextMenu } from '@/components/ContextMenu'
import { DockedChat } from '@/components/SideChat'
import { agentNameNow } from '@/data/inbox'
import { SplitResizer } from '@/components/PaneResizer'
import { usePersistentState } from '@/data/persist'
import { usePolled } from '@/data/polled'
import { loadChats } from '@/data/chats'
import { CHATS_POLL_MS } from '@/data/poll-plan'
import { FLOAT_PINS_KEY } from '@/data/float-pins'
import type { MenuItem } from '@/data/menu'

export function DockButton({ id, setId }: { id: string; setId: (id: string) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const [pins] = usePersistentState<string[]>(FLOAT_PINS_KEY, [])
  const { value: chats } = usePolled('agent.chats', loadChats, CHATS_POLL_MS)
  const label = (c: string) => agentNameNow(c)?.name ?? chats?.find((x) => x.id === c)?.title ?? 'Chat'
  const pinned = pins.map((c) => ({ label: label(c), checked: c === id, action: 'local' as const, run: () => setId(c) }))
  const items: MenuItem[] = [
    ...(pinned.length ? pinned : [{ label: 'No pinned chats', disabled: 'Pin a chat as a floating chat first (its pin button); pinned chats can dock here' }]),
    { label: 'Close the docked chat', separator: true, action: 'local', disabled: id ? undefined : 'No chat is docked', run: () => setId('') }
  ]
  return (
    <>
      <button
        type="button"
        className={`icon-btn lf-dock-btn${id ? ' is-on' : ''}`}
        data-action="local"
        aria-label="Dock a chat under the files"
        title="Dock a pinned chat under the file tree"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setAt({ x: r.left, y: r.bottom + 4 })
        }}
      >
        <Icon name="chat" size={14} />
      </button>
      <ContextMenu at={at} items={items} onClose={() => setAt(null)} label="Dock a chat" />
    </>
  )
}

export function DockPanel({ id, onClose, onSwitch, share, setShare }: { id: string; onClose: () => void; onSwitch?: (id: string) => void; share: number; setShare: (s: number) => void }) {
  return (
    <>
      <SplitResizer share={share} setShare={setShare} max={0.9} label="Resize the docked chat" />
      <DockedChat key={id} id={id} onClose={onClose} closeTitle="Undock this chat" onSwitch={onSwitch} />
    </>
  )
}
