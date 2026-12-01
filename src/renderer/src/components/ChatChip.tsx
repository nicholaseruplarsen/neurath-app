import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react'
import { AgentAvatar } from '@/components/AgentAvatar'
import { useInbox } from '@/data/inbox'
import { openAgent } from '@/data/home'
import { findChatRef } from '@/data/chat-refs'
import { findTask, useTaskLinks } from '@/data/task-links'
import { CONTEXT_ITEMS_EVENT } from '@/data/closed-cards'
import { openFloatingChat } from '@/data/floating-chat'
import { chatHref, chatOpenProps } from '@/data/chat-open'
import type { MenuItem } from '@/data/menu'
import { nameWithModel } from '../../../shared/inbox'
import '@/styles/chat-chip.css'

export function ChatChip({ id, code = false, fallback }: { id: string; code?: boolean; fallback?: ReactNode }) {
  const inbox = useInbox()
  const links = useTaskLinks()
  const ref = findChatRef(inbox, id)
  const task = links ? findTask(links.tasks, ref?.id ?? id) : null
  const chip = useRef<HTMLAnchorElement>(null)
  const chatId = ref?.id
  useEffect(() => {
    const el = chip.current
    if (!el || !chatId) return
    const addItems = (e: Event) => {
      const items = (e as CustomEvent<{ items: MenuItem[] }>).detail.items
      items.push(
        { label: 'Open in pop-out', key: 'p', run: () => openFloatingChat({ provider: 'claude-code', id: chatId }) },
        { label: 'Copy chat id', key: 'i', run: () => navigator.clipboard.writeText(chatId) }
      )
    }
    el.addEventListener(CONTEXT_ITEMS_EVENT, addItems)
    return () => el.removeEventListener(CONTEXT_ITEMS_EVENT, addItems)
  }, [chatId])
  if (!ref) return <>{fallback ?? (code ? <code>{id}</code> : id)}</>
  const title = task?.title ?? ref.title
  const open = (e: MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (task && links) links.open(task)
    else openAgent(ref.id)
  }
  return (
    <a
      ref={chip}
      href={chatHref(ref.id)}
      className="chat-chip"
      data-chat={ref.id}
      title={`${nameWithModel(ref.agent)}${title ? `\n${title}` : ''}\n\nOpen this chat`}
      onClick={open}
      {...chatOpenProps(ref.id)}
    >
      <AgentAvatar agent={ref.agent} size={14} jarvis={ref.agent.name === 'Jarvis'} />
      <span className="chat-chip-name">{ref.agent.name}</span>
      <span className="chat-chip-id">{id.slice(0, 8)}</span>
    </a>
  )
}
