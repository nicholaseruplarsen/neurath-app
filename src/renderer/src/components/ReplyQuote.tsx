import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '@/components/icons'
import { MessageContent } from '@/components/MessageContent'
import { AgentAvatar, MyAvatar } from '@/components/AgentAvatar'
import { useInbox } from '@/data/inbox'
import { findQuoted, quoteSender, splitReply } from '@/data/quote'
import { envelope, envelopeVerb, useEnvelopeSender } from '@/data/envelopes'
import { bundleParts } from '../../../shared/envelope'

export function ReplyChip({ quote, from, onRemove, sent = false }: {
  quote: string
  from: string
  onRemove: () => void
  sent?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState({ quote, from })
  const [found, setFound] = useState<string | null>(null)
  const leaving = !quote && !!shown.quote
  useEffect(() => {
    if (quote) {
      setShown({ quote, from })
      return
    }
    const t = setTimeout(() => setShown({ quote: '', from: '' }), sent ? 0 : 160)
    return () => clearTimeout(t)
  }, [quote, from, sent])
  useEffect(() => setOpen(false), [quote])
  useEffect(() => {
    if (quote && !from && quote === shown.quote && ref.current) setFound(quoteSender(ref.current, quote))
  }, [quote, from, shown.quote])
  const sender = shown.from || found || 'the message'
  if (!shown.quote || (leaving && sent)) return null
  return (
    <div
      ref={ref}
      className="reply-chip"
      role="group"
      aria-label={`Replying to ${sender}`}
      data-open={open || undefined}
      data-leaving={leaving || undefined}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || leaving) return
        e.preventDefault()
        e.stopPropagation()
        if (open) setOpen(false)
        else onRemove()
      }}
    >
      <div className="reply-chip-body">
        <div className="reply-chip-label">
          <Icon name="reply" size={11} />
          Replying to
          <SenderAvatar name={sender} />
          <b>{sender}</b>
        </div>
        <div className="reply-chip-text" title={open ? undefined : shown.quote}>
          {open ? <MessageContent text={shown.quote} /> : shown.quote.replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ')}
        </div>
      </div>
      <button type="button" className="reply-chip-btn reply-chip-toggle" disabled={leaving} aria-expanded={open} aria-label={open ? 'Show less of the quote' : 'Show all of the quote'} title={open ? 'Show less' : 'Show all of the quote'} onClick={() => setOpen(!open)}>
        <Icon name="chevronDown" size={13} />
      </button>
      <button type="button" className="reply-chip-btn" disabled={leaving} aria-label="Remove quote" title="Remove quote (Escape)" onClick={onRemove}>
        <Icon name="close" size={13} />
      </button>
    </div>
  )
}

function SenderAvatar({ name }: { name: string }) {
  const inbox = useInbox()
  if (name === 'Owner') return <MyAvatar size={14} />
  const agent = Object.values(inbox?.names ?? {}).find((a) => a.name === name)
  if (!agent) return null
  return <AgentAvatar agent={agent} size={14} jarvis={agent.name === 'Jarvis'} />
}

const longQuotes = new Map<string, boolean>()

const whenIdle = (f: () => void): (() => void) => {
  if (typeof requestIdleCallback !== 'function') {
    const t = window.setTimeout(f, 200)
    return () => clearTimeout(t)
  }
  const id = requestIdleCallback(f, { timeout: 1000 })
  return () => cancelIdleCallback(id)
}

export const QuoteBlock = memo(function QuoteBlock({ quote, cwd }: { quote: string; cwd?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [long, setLong] = useState(() => longQuotes.get(quote) ?? false)
  const [source, setSource] = useState<string | null>(null)
  const look = () => {
    const found = ref.current ? findQuoted(ref.current, quote) : null
    setSource(found ? (found.dataset.sender ?? (found.dataset.from === 'User' ? 'you' : (found.dataset.from ?? 'the message'))) : null)
    return found
  }
  useEffect(() => whenIdle(() => void look()), [quote])
  useLayoutEffect(() => {
    const el = body.current
    if (!el || open) return
    const is = el.scrollHeight > el.clientHeight + 2
    if (longQuotes.size > 200) longQuotes.clear()
    longQuotes.set(quote, is)
    setLong(is)
  }, [quote, open])
  const jump = () => {
    const found = look()
    if (!found) return
    found.scrollIntoView({ block: 'center', behavior: 'smooth' })
    found.dataset.flash = 'true'
    setTimeout(() => delete found.dataset.flash, 1400)
  }
  return (
    <div className="reply-quote" ref={ref} onPointerEnter={() => source === null && look()}>
      <button
        type="button"
        className="reply-quote-head small"
        disabled={source === null}
        title={source === null ? 'The quoted message isn’t loaded in this chat; load earlier messages to go to it' : 'Go to the quoted message'}
        onClick={jump}
      >
        <Icon name="reply" size={12} />
        {source === null ? 'Quoted' : `Replying to ${source}`}
      </button>
      <div className="reply-quote-text" ref={body} data-open={open || undefined} data-long={long || undefined}>
        <MessageContent text={quote} cwd={cwd} />
      </div>
      {(long || open) && (
        <button type="button" className="reply-quote-more small" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  )
})

export function PendingText({ text }: { text: string }) {
  const parts = bundleParts(text)
  if (parts) return <>{parts.map((p, i) => <div key={i} className="t-pending-part"><PendingPart text={p} /></div>)}</>
  return <PendingPart text={text} />
}

function PendingPart({ text }: { text: string }) {
  const env = envelope(text)
  const sender = useEnvelopeSender(env)
  if (env)
    return (
      <>
        <div className="t-msg-label small t-env-label" title={`${envelopeVerb(env)} ${sender?.agent.name ?? env.from ?? 'an agent'}: an agent’s message, not one you typed`}>
          {env.about && <span className="t-env-about" title={env.about}>{env.about}</span>}
          <b className="t-env-name">{sender?.agent.name ?? env.from}</b>
          {sender && <AgentAvatar agent={sender.agent} size={20} jarvis={sender.agent.name === 'Jarvis'} />}
        </div>
        <MessageContent text={env.body} />
      </>
    )
  const reply = splitReply(text)
  if (!reply) return <MessageContent text={text} />
  return (
    <>
      <QuoteBlock quote={reply.quote} />
      {reply.body && <MessageContent text={reply.body} />}
    </>
  )
}
