import { useState } from 'react'
import { Icon } from '@/components/icons'
import { AgentAvatar } from '@/components/AgentAvatar'
import { ContextMenu } from '@/components/ContextMenu'
import { useAgentName } from '@/data/inbox'
import { usePersistentState } from '@/data/persist'
import { usePolled } from '@/data/polled'
import { loadChats } from '@/data/chats'
import type { MenuItem } from '@/data/menu'
import { FLOAT_INITIAL, closeFloatingChat, openFloatingChat, type FloatState } from '@/data/floating-chat'
import { FLOAT_PIN_MAX, FLOAT_PINS_KEY, floatWindowId, pinFloat, pinShortcut, pinStateKey, setPinnedOpen } from '@/data/float-pins'

import { CHATS_POLL_MS } from '@/data/poll-plan'

export function PinPills({ pins }: { pins: string[] }) {
  return (
    <>
      {pins.map((id, i) => (
        <PinPill key={id} id={id} slot={i + 1} />
      ))}
    </>
  )
}

function PinPill({ id, slot }: { id: string; slot: number }) {
  const [state] = usePersistentState<FloatState>(pinStateKey(id), FLOAT_INITIAL)
  const agent = useAgentName(id)
  const { value: chats } = usePolled('agent.chats', loadChats, CHATS_POLL_MS)
  const chat = chats?.find((c) => c.id === id)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const name = agent?.name ?? chat?.title ?? 'Pinned chat'
  const key = pinShortcut(slot)
  if (state.open) return null
  const items: MenuItem[] = [
    { label: `Open ${name}`, key: 'o', run: () => setPinnedOpen(id, true) },
    {
      label: 'Unfloat (back into the app)',
      key: 'f',
      run: () => {
        pinFloat(id, false)
        openFloatingChat({ provider: chat?.provider ?? 'claude-code', id })
      }
    },
    { label: 'Unpin', key: 'u', separator: true, run: () => pinFloat(id, false) }
  ]
  return (
    <>
      <button
        type="button"
        className="float-launch is-pin"
        data-action="ui.pinFloatingChat"
        aria-label={`Open the ${name} chat`}
        title={`Message ${name} from a floating chat${key ? ` (${key})` : ''}. Right-click to unfloat or unpin.`}
        onClick={() => setPinnedOpen(id, true)}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu({ x: e.clientX, y: e.clientY })
        }}
      >
        {agent ? <AgentAvatar agent={agent} size={16} jarvis={agent.name === 'Jarvis'} /> : <span className={`float-dot${chat?.running ? ' is-running' : ''}`} aria-hidden />}
        <span>{name}</span>
        {key && <kbd className="float-launch-key">{key}</kbd>}
      </button>
      <ContextMenu at={menu} items={items} onClose={() => setMenu(null)} label={`${name} pill menu`} />
    </>
  )
}

export function PinButton({ id, pin }: { id: string | undefined; pin?: { id: string; slot: number } }) {
  const [pins] = usePersistentState<string[]>(FLOAT_PINS_KEY, [])
  const on = !!id && pins.includes(id)
  const full = !on && pins.length >= FLOAT_PIN_MAX
  if (floatWindowId()) return null
  return (
    <button
      type="button"
      className={`icon-btn${on ? ' is-on' : ''}`}
      data-action="ui.pinFloatingChat"
      aria-label={on ? 'Unpin this floating chat' : 'Pin as floating chat'}
      aria-pressed={on}
      title={!id ? 'Only Neurath’s own chats can be pinned: send it a message here first' : full ? `${FLOAT_PIN_MAX} chats are pinned already: unpin one first` : on ? `Pinned: its pill and ${pinShortcut(pins.indexOf(id) + 1) ?? 'pill'} open it. Click to unpin` : 'Pin as floating chat: a pill bottom right with its own shortcut, open beside the other floating chats'}
      disabled={!id || full}
      onClick={() => {
        if (!id) return
        pinFloat(id, !on)
        if (!on && !pin) closeFloatingChat()
      }}
    >
      <Icon name="external" size={13} />
    </button>
  )
}
