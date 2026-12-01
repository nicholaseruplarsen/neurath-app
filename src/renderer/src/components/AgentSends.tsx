import { useEffect, useState, type ReactNode } from 'react'
import { AgentAvatar, MyAvatar } from '@/components/AgentAvatar'
import { Icon } from '@/components/icons'
import { MessageContent } from '@/components/MessageContent'
import { AttachmentThumbs } from '@/components/Attachments'
import { usePersistentState } from '@/data/persist'
import { useInbox } from '@/data/inbox'
import { useChatSubtitle } from '@/data/chat-subtitle'
import { TASK_STATUS, findTask, useTaskLinks } from '@/data/task-links'
import { isLongSend, openSend, recipientOf, type Send } from '@/data/sends'
import type { ToolItem } from '../../../shared/sessions'
import type { Attachment } from '../../../shared/attachments'

export function Jump({ go, title, children }: { go: () => Promise<void>; title: string; children: ReactNode }) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <>
      <a
        href="#"
        className="t-name-link"
        title={error ?? title}
        aria-busy={busy || undefined}
        onClick={(e) => {
          e.preventDefault()
          setError(null)
          setBusy(true)
          go().catch((err: Error) => setError(err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))).finally(() => setBusy(false))
        }}
      >
        {children}
      </a>
      {error && <span className="jv-jump-error">{error}</span>}
    </>
  )
}

const VERB: Partial<Record<Send['tool'], string>> = { start_task: 'Started', forward_to_user: 'Forwarded to' }

export function SentMessage({
  item,
  send,
  from,
  images,
  cwd,
  memoryKey,
  revealSeq,
  call
}: {
  item: ToolItem
  send: Send
  from: string | null
  images: Attachment[]
  cwd?: string
  memoryKey: string
  revealSeq?: number
  call: ReactNode
}) {
  const inbox = useInbox()
  const links = useTaskLinks()
  const [open, setOpen] = usePersistentState(`task-call.${memoryKey}.open`, false)
  const [opening, setOpening] = useState(false)
  const long = isLongSend(send.text)
  const [unfolded, setUnfolded] = usePersistentState(`send.${memoryKey}.unfolded`, false)
  useEffect(() => {
    if (revealSeq !== undefined) {
      setOpen(true)
      setUnfolded(true)
    }
  }, [revealSeq])
  const to = recipientOf(send, inbox)
  const task = links && to.id ? findTask(links.tasks, to.id) : null
  const failed = item.status === 'error'
  const pending = item.status === 'pending'
  const subtitle = useChatSubtitle(to.id)
  const doing = send.title ?? subtitle
  const about = doing && doing !== to.agent.name ? doing : null
  const inPane = links ? (chat: string) => {
    const t = findTask(links.tasks, chat)
    if (t) links.open(t)
    return !!t
  } : undefined
  return (
    <div className={`task-call t-send${open ? ' is-open' : ''}`} data-markdown={send.text || undefined} data-state={failed ? 'failed' : pending ? 'pending' : 'sent'}>
      <div className="t-send-head">
        <Icon name={send.tool === 'start_task' ? 'plus' : 'arrowRight'} size={12} />
        <span className="t-send-verb">{VERB[send.tool] ?? (failed ? 'Couldn’t send to' : 'To')}</span>
        <Jump go={() => openSend(item, send, from, inbox, inPane)} title={failed || pending ? (to.me ? 'Open your inbox' : `Open ${to.agent.name}’s chat`) : to.me ? 'Open this conversation in your inbox' : `Open ${to.agent.name}’s chat at this message`}>
          {to.me ? <MyAvatar size={18} /> : <AgentAvatar agent={to.agent} size={18} jarvis={to.agent.name === 'Jarvis'} />}
          <b className="t-send-name">{to.agent.name}</b>
          {about && <span className="t-send-about" title={about}>· {about}</span>}
        </Jump>
        {task && (
          <span className="t-send-status">
            <span className="task-dot" data-state={task.state} aria-hidden />
            {TASK_STATUS[task.state]}
          </span>
        )}
        <span className="t-send-fill" />
        {pending ? <span className="t-send-note is-writing" title="The agent is still writing this message; it goes out when its tool call finishes">Writing…</span> : failed ? <span className="t-send-note is-error" title={item.output}>Not sent</span> : null}
        <button type="button" className="task-call-toggle" aria-expanded={open} onClick={() => (setOpening(!open), setOpen(!open))} title={open ? 'Hide the call' : 'Show the call: its arguments, result and timing'}>
          <Icon name="chevronRight" size={11} />
          <span className="sr-only">{open ? 'Hide the call' : 'Show the call'}</span>
        </button>
      </div>
      {send.text ? (
        <div className={`t-send-body${long && !unfolded ? ' is-folded' : ''}`}>
          <MessageContent text={send.text} cwd={cwd} />
        </div>
      ) : (
        <div className="t-send-body t-send-empty">{pending ? 'Writing the message…' : 'No message text'}</div>
      )}
      {long && (
        <div className="t-send-more">
          <button type="button" className="btn btn-ghost btn-sm" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)}>
            {unfolded ? 'Show less' : 'Show all'}
          </button>
        </div>
      )}
      {images.length > 0 && (
        <div className="t-send-images">
          <AttachmentThumbs attachments={images} />
        </div>
      )}
      {open && <div className={`task-call-body${opening ? ' is-opening' : ''}`}>{call}</div>}
    </div>
  )
}
