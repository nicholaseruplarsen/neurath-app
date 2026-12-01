import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useChats } from '@/data/chats'
import { usePersistentState } from '@/data/persist'
import { linesLabel, type AskPending, type AskSpan } from '@/data/tex-ask'
import type { ChatSummary } from '../../../shared/agent'

const nameOf = (c: ChatSummary) => (c.agent ? `${c.agent} · ${c.title}` : c.title)
const isMac = navigator.platform.startsWith('Mac')

export function AskPrompt({
  file,
  span,
  at,
  busy,
  onSend,
  onClose
}: {
  file: string
  span: AskSpan
  at: { left: number; top: number }
  busy: boolean
  onSend: (instruction: string, chat: string, who: string) => void
  onClose: () => void
}) {
  const [chats] = useChats('tex-ask', false)
  const [picked, setPicked] = usePersistentState<Record<string, string>>('tex.askChat', {})
  const [draft, setDraft] = usePersistentState<string>(`tex.askDraft:${file}`, '')
  const box = useRef<HTMLTextAreaElement>(null)
  const options = useMemo(() => (chats ?? []).filter((c) => !c.archived).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [chats])
  const chat = options.find((c) => c.id === picked[file]) ?? null
  useEffect(() => box.current?.focus(), [])
  const why = busy ? 'Sending…' : !chat ? 'Choose who to ask' : !draft.trim() ? 'Say what should change' : null
  const send = () => {
    if (why || !chat) return
    const who = chat.agent ?? chat.title
    onSend(draft, chat.id, who.length > 32 ? `${who.slice(0, 31)}…` : who)
    setDraft('')
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
    } else if (e.key === 'Enter' && !e.shiftKey && e.target instanceof HTMLTextAreaElement) {
      e.preventDefault()
      send()
    }
  }
  return (
    <div className="tex-ask" style={{ left: at.left, top: at.top }} role="dialog" aria-label={`Ask an agent to edit ${linesLabel(span.lines)}`} onKeyDown={onKey}>
      <div className="tex-ask-head small">
        <span className="muted">Edit {linesLabel(span.lines)} with</span>
        <select
          className="input input-sm tex-ask-who"
          value={chat?.id ?? ''}
          onChange={(e) => setPicked((m) => ({ ...m, [file]: e.target.value }))}
          aria-label="Agent to ask"
          disabled={!options.length}
          title={chats === null ? 'Loading chats…' : options.length ? 'The chat that gets the request; remembered for this file' : 'No chats yet'}
        >
          {!chat && <option value="">{chats === null ? 'Loading chats…' : 'Choose a chat…'}</option>}
          {options.map((c) => (
            <option key={c.id} value={c.id}>
              {nameOf(c)}
            </option>
          ))}
        </select>
      </div>
      <textarea ref={box} className="input tex-ask-input" rows={3} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="What should change? e.g. tighten this, fix the maths" aria-label="What should change" />
      <div className="tex-ask-foot small">
        <span className="muted" title="⇧Enter starts a new line">
          Enter sends · Esc closes
        </span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary btn-sm" onClick={send} disabled={!!why} title={why ?? `Send to ${chat?.agent ?? chat?.title}; its edit applies at once with a diff and Undo`}>
          Send
        </button>
      </div>
    </div>
  )
}

export function AskBar({
  pending,
  diff,
  onStop,
  onFinished,
  onUndo,
  onDismiss
}: {
  pending: AskPending | null
  diff: { who: string; lines: [number, number]; overlap: boolean } | null
  onStop: () => void
  onFinished: (p: AskPending) => void
  onUndo: () => void
  onDismiss: () => void
}) {
  const [chats] = useChats(pending ? `${pending.chat}:${pending.applied}` : 'tex-ask-idle', !!pending)
  const seen = useRef(false)
  const chat = pending ? chats?.find((c) => c.id === pending.chat) : undefined
  const busy = !!chat && (chat.running || chat.queued > 0)
  const [late, setLate] = useState(false)
  useEffect(() => {
    seen.current = false
    setLate(false)
    if (!pending) return
    const t = setTimeout(() => setLate(true), 20000)
    return () => clearTimeout(t)
  }, [pending?.chat, pending?.lines[0]])
  useEffect(() => {
    if (!pending || !chat) return
    if (busy) seen.current = true
    else if (seen.current || late) onFinished(pending)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, late, !!chat, pending?.applied])
  if (!pending && !diff) return null
  const mod = isMac ? '⌘' : 'Ctrl+'
  return (
    <div className="lf-conflict tex-askbar small" role="status">
      {diff ? (
        <span>
          {diff.who} changed {linesLabel(diff.lines)}
          {diff.overlap && <b> · You changed that text too while waiting; {mod}Z brings yours back</b>}
          {pending && ' · still working…'}
        </span>
      ) : (
        <span>
          Asked {pending!.who} to edit {linesLabel(pending!.lines)}. Waiting for its edit…
        </span>
      )}
      {diff && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={onUndo} title={`Put back the text from before ${diff.who}’s edit (${mod}Z also undoes it)`}>
          Undo
        </button>
      )}
      {diff && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss} title="Keep the edit and hide the diff">
          Keep
        </button>
      )}
      {pending && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={onStop} title="Stop watching for its edit; a later write then shows as a change on disk">
          Stop waiting
        </button>
      )}
    </div>
  )
}
