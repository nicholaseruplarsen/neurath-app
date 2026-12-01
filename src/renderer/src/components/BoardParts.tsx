import { useState } from 'react'
import { Icon } from '@/components/icons'
import { AgentAvatar } from '@/components/AgentAvatar'
import { usePersistentState } from '@/data/persist'
import { menuError } from '@/data/menu'
import { ago } from '@/data/inbox'
import { actorName, chipText, type LabelChip } from '@/data/board'
import { nameHue, type InboxRow } from '../../../shared/inbox'
import type { BoardHolder } from '../../../shared/board'

export function HolderAvatar({ holder, chat, rows, size = 28 }: { holder: BoardHolder | null; chat: string | null; rows: InboxRow[]; size?: number }) {
  const row = rows.find((r) => r.id === holder?.id) ?? (holder ? undefined : rows.find((r) => r.id === chat))
  if (row) return <AgentAvatar agent={row} size={size} id={row.id} nested />
  if (!holder) return <span className="bd-avatar is-none" style={{ width: size, height: size }} aria-hidden />
  const name = holder.name ?? holder.id
  return (
    <span className="bd-avatar" style={{ width: size, height: size, background: `hsl(${nameHue(name)} 45% 40%)` }} title={`${name} (${holder.harness})`} aria-hidden>
      {name.slice(0, 1).toUpperCase()}
    </span>
  )
}

export function ActorLine({ holder, chat, rows, at, extra }: { holder: BoardHolder | null; chat: string | null; rows: InboxRow[]; at: string; extra?: string }) {
  const { name, via } = actorName(holder, chat, rows)
  return (
    <span className="bd-msg-head">
      <span className={`bd-msg-name${holder || chat ? '' : ' is-none'}`}>{name}</span>
      {via && <span className="bd-msg-via">via {via}</span>}
      {extra && <span className="bd-msg-via">{extra}</span>}
      <time className="bd-msg-time" dateTime={at} title={new Date(at).toLocaleString()}>
        {ago(at)}
      </time>
    </span>
  )
}

export function Chips({ chips }: { chips: LabelChip[] }) {
  if (!chips.length) return null
  return (
    <span className="bd-chips">
      {chips.map((c) => (
        <span key={chipText(c)} className="bd-chip" data-tone={c.tone}>
          <span className="bd-chip-k">{c.key}</span>
          {c.value !== null && (
            <>
              <span className="bd-chip-eq">=</span>
              <span className="bd-chip-v">{c.value}</span>
            </>
          )}
        </span>
      ))}
    </span>
  )
}

export function Composer({ draftKey, placeholder, label, hint, onSend }: { draftKey: string; placeholder: string; label: string; hint: string; onSend: (body: string) => Promise<unknown> }) {
  const [draft, setDraft] = usePersistentState<string>(draftKey, '')
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState('')
  const send = () => {
    const body = draft.trim()
    if (!body || sending) return
    setSending(true)
    onSend(body)
      .then(
        () => {
          setDraft('')
          setFailed('')
        },
        (e: Error) => setFailed(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
      )
      .finally(() => setSending(false))
  }
  return (
    <div className="bd-compose-wrap">
      {failed && (
        <p className="bd-note small is-error" role="alert">
          Not sent: {failed}
        </p>
      )}
      <div className="bd-compose">
        <textarea
          className="input-bare bd-input"
          rows={1}
          value={draft}
          placeholder={placeholder}
          aria-label={label}
          title={hint}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            }
          }}
        />
        <button type="button" className="icon-btn bd-send" data-action="local" disabled={!draft.trim() || sending} title={!draft.trim() ? 'Write a message first' : sending ? 'Sending…' : 'Send (Enter)'} aria-label="Send" onClick={send}>
          <Icon name="send" size={13} />
        </button>
      </div>
    </div>
  )
}

export function BoardError({ text, retry }: { text: string; retry: () => Promise<void> }) {
  return (
    <div className="ib-empty small" role="alert">
      <p className="muted">The board didn’t load: {text}</p>
      <button type="button" className="btn btn-sm" data-action="local" onClick={() => void retry().catch(menuError)}>
        Retry
      </button>
    </div>
  )
}
