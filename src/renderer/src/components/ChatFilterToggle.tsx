import { useRef, type KeyboardEvent } from 'react'
import { CHAT_FILTER_SHORTCUT, type ChatFilter } from '@/data/chat-filter'
import { IterationToggle } from './IterationToggle'

const MODES: { id: ChatFilter; label: string; title: string }[] = [
  { id: 'all', label: 'All', title: `Show everything in this chat (${CHAT_FILTER_SHORTCUT} switches)` },
  { id: 'mine', label: 'Mine', title: `Show only your own messages and the agent’s answer to each (${CHAT_FILTER_SHORTCUT} switches)` }
]

export function ChatFilterToggle({ chat, mode, onChange, disabled }: { chat?: string | null; mode: ChatFilter; onChange: (m: ChatFilter) => void; disabled?: string | null }) {
  const buttons = useRef<Partial<Record<ChatFilter, HTMLButtonElement | null>>>({})
  const key = (e: KeyboardEvent) => {
    const to = ({ ArrowLeft: 'all', ArrowRight: 'mine', Home: 'all', End: 'mine' } as Record<string, ChatFilter>)[e.key]
    if (!to) return
    e.preventDefault()
    onChange(to)
    buttons.current[to]?.focus()
  }
  return (
    <>
      {chat !== undefined && <IterationToggle chat={chat} />}
      <div className="seg hxl-filter" role="radiogroup" aria-label="Show messages" data-action="ui.chatFilter" onKeyDown={key}>
        {MODES.map((m) => (
          <button
            key={m.id}
            ref={(el) => void (buttons.current[m.id] = el)}
            type="button"
            role="radio"
            aria-checked={m.id === mode}
            tabIndex={m.id === mode ? 0 : -1}
            className={m.id === mode ? 'is-on' : undefined}
            disabled={!!disabled}
            title={disabled ?? m.title}
            onClick={() => onChange(m.id)}
          >
            {m.label}
          </button>
        ))}
      </div>
    </>
  )
}
