import type { PointerEvent as ReactPointerEvent } from 'react'
import { Icon } from '@/components/icons'
import { UnreadBadge } from '@/components/Inbox'
import { ProviderIcon } from '@/components/ui'
import { AgentAvatar } from '@/components/AgentAvatar'
import { ChatPane } from '@/screens/harness/ChatPane'
import { useAgentName } from '@/data/inbox'
import { usePolled } from '@/data/polled'
import { loadChats } from '@/data/chats'
import { useSessions } from '@/data/sessions'
import type { PickedTask } from '@/data/task-links'
import { managedChat, type FloatTarget } from '@/data/floating-chat'

import { CHATS_POLL_MS } from '@/data/poll-plan'

export type DragProps = {
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void
  onPointerMove: (e: ReactPointerEvent<HTMLElement>) => void
  onPointerUp: (e: ReactPointerEvent<HTMLElement>) => void
  onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => void
}

export function MinimizedPill({ target, dragProps, onClose }: { target: FloatTarget | null; dragProps: DragProps; onClose: () => void }) {
  const { sessions } = useSessions()
  const { value: chats } = usePolled('agent.chats', loadChats, CHATS_POLL_MS)
  const session = target ? sessions.find((s) => s.provider === target.provider && s.id === target.id) : undefined
  const managed = target ? managedChat(target, chats) : undefined
  const title = managed?.title ?? session?.title ?? 'Floating chat'
  return (
    <div className="float-pill-row">
      <button type="button" className="float-pill" aria-label={`Show the floating chat: ${title}`} title="Click to show, drag to move" {...dragProps}>
        <span className={`float-dot${managed?.running ? ' is-running' : ''}`} aria-hidden />
        <span className="float-pill-title">{title}</span>
        {managed?.running && <span className="float-pill-note">working</span>}
        <UnreadBadge />
      </button>
      <button type="button" className="icon-btn float-pill-close" aria-label="Close the floating chat" title="Close" onClick={onClose}>
        <Icon name="close" size={12} />
      </button>
    </div>
  )
}

export function FloatTaskChat({ task, onTask }: { task: PickedTask; onTask: (t: PickedTask) => void }) {
  const { value: chats, error, reload } = usePolled('agent.chats', loadChats, CHATS_POLL_MS)
  const managed = chats?.find((c) => c.id === task.id || c.transcriptId === task.id)
  if (!managed) return <p className="float-empty muted small">{!chats ? (error ? `Can’t reach Neurath’s chats: ${error}` : 'Reading the chat…') : 'This task’s chat isn’t one of Neurath’s chats any more.'}</p>
  const reopen = managed.archived ? () => window.neurath.call('agent.archiveChat', managed.id, false).then(reload) : undefined
  return (
    <div className="float-full">
      <ChatPane key={managed.id} chat={managed.id} head={null} reopen={reopen} onOpenTask={onTask} />
    </div>
  )
}

export function ChatAvatar({ id, provider, live }: { id: string | undefined; provider: FloatTarget['provider']; live?: boolean }) {
  const agent = useAgentName(id)
  return agent ? <AgentAvatar agent={agent} size={18} jarvis={agent.name === 'Jarvis'} /> : <ProviderIcon provider={provider} live={live} size={13} />
}
