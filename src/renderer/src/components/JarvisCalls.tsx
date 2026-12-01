import { chatOpenProps } from '@/data/chat-open'
import { useEffect, useState, type ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { usePersistentState } from '@/data/persist'
import { openChatAt, openJarvisCall, openJarvisSend, scopeOf, useJarvisLinks } from '@/data/jarvis'

function Jump({ go, title, children }: { go: () => Promise<void>; title: string; children: ReactNode }) {
  const [error, setError] = useState<string | null>(null)
  return (
    <>
      <a
        href="#"
        className="task-link"
        title={error ?? title}
        onClick={(e) => {
          e.preventDefault()
          setError(null)
          go().catch((err: Error) => setError(err.message))
        }}
      >
        {children}
      </a>
      {error && <span className="jv-jump-error">{error}</span>}
    </>
  )
}

export function JarvisSend({ id, to, failed, memoryKey, revealSeq, call }: { id: string | undefined; to: string; failed: boolean; memoryKey: string; revealSeq?: number; call: ReactNode }) {
  const [open, setOpen] = usePersistentState(`task-call.${memoryKey}.open`, false)
  const [opening, setOpening] = useState(false)
  useEffect(() => {
    if (revealSeq !== undefined) setOpen(true)
  }, [revealSeq])
  return (
    <div className={`task-call task-call-send${open ? ' is-open' : ''}`}>
      <div className="task-line">
        <Icon name="reply" size={11} />
        <span>
          {failed ? 'Couldn’t send to ' : 'Sent to '}
          {id && !failed ? (
            <Jump go={() => openJarvisSend(id)} title={`Open ${to}’s chat at this message`}>
              {to}
            </Jump>
          ) : (
            to
          )}
        </span>
        <button type="button" className="task-call-toggle" aria-expanded={open} onClick={() => (setOpening(!open), setOpen(!open))} title={open ? 'Hide the call' : 'Show the call: its arguments, result and timing'}>
          <Icon name="chevronRight" size={11} />
          <span className="sr-only">{open ? 'Hide the call' : 'Show the call'}</span>
        </button>
      </div>
      {open && <div className={`task-call-body${opening ? ' is-opening' : ''}`}>{call}</div>}
    </div>
  )
}

export function ViaJarvis({ via, from, inline = false }: { via: string; from?: { chat: string; call: string }; inline?: boolean }) {
  if (inline)
    return from ? (
      <Jump go={() => openJarvisCall(from.chat, from.call)} title={`Open ${via}’s chat where it sent this`}>
        Open in {via}’s chat
      </Jump>
    ) : null
  return (
    <div className="t-msg-label small" title={`${via} typed this into the chat for you`}>
      Sent via{' '}
      {from ? (
        <Jump go={() => openJarvisCall(from.chat, from.call)} title={`Open ${via}’s chat where it sent this`}>
          {via}
        </Jump>
      ) : (
        via
      )}
    </div>
  )
}

export function OrchLink({ id, children }: { id: string; children: ReactNode }) {
  const targets = useJarvisLinks()
  const t = targets?.find((x) => x.id === id)
  if (!t) return <span>{children}</span>
  return (
    <a
      href="#"
      className="task-link"
      title={`Open the ${t.name} chat`}
      {...chatOpenProps(t.id)}
      onClick={(e) => {
        e.preventDefault()
        openChatAt(t.id, scopeOf(t), null)
      }}
    >
      {children}
    </a>
  )
}
