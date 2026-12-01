import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Icon } from '@/components/icons'
import { MyAvatar } from '@/components/AgentAvatar'
import { linesLabel, type PdfDraft, type Spot } from '@/data/pdf-notes'
import { repliedByAgent, type PdfComment } from '../../../shared/pdf-comments'

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

function moveFocus(e: ReactKeyboardEvent<HTMLElement>) {
  const cards = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-card]')]
  const i = cards.indexOf(document.activeElement as HTMLElement)
  const go = (n: number) => cards[Math.max(0, Math.min(cards.length - 1, n))]?.focus()
  if (e.key === 'ArrowDown') go(i + 1)
  else if (e.key === 'ArrowUp') go(i < 0 ? cards.length - 1 : i - 1)
  else if (e.key === 'Home') go(0)
  else if (e.key === 'End') go(cards.length - 1)
  else return
  e.preventDefault()
}

export function PdfCommentsPanel({
  list,
  error,
  reload,
  spots,
  active,
  draft,
  setDraft,
  post,
  update,
  remove,
  reveal,
  toSource,
  showResolved,
  setShowResolved
}: {
  list: PdfComment[] | null
  error: string | null
  reload: () => void
  spots: Record<string, Spot | null>
  active: string | null
  draft: PdfDraft | null
  setDraft: (d: PdfDraft | null) => void
  post: (d: PdfDraft) => Promise<void>
  update: (c: PdfComment, patch: { text?: string; resolved?: boolean }) => Promise<void>
  remove: (c: PdfComment) => void
  reveal: (c: PdfComment) => void
  toSource?: (lines: [number, number]) => void
  showResolved: boolean
  setShowResolved: (v: boolean) => void
}) {
  const all = list ?? []
  const shown = all.filter((c) => showResolved || !c.resolved)
  const order = (c: PdfComment) => {
    const s = spots[c.id]
    return s ? s.page * 1e7 + s.start : c.anchor.page * 1e7
  }
  const here = shown.filter((c) => spots[c.id] !== null).sort((a, b) => order(a) - order(b))
  const gone = shown.filter((c) => spots[c.id] === null)
  const open = all.filter((c) => c.kind === 'comment' && !c.resolved).length
  const resolved = all.filter((c) => c.resolved).length
  const card = (c: PdfComment) => <Card key={c.id} c={c} gone={spots[c.id] === null} active={active === c.id} update={update} remove={remove} reveal={reveal} toSource={toSource} />

  return (
    <div className="pv-notes" role="region" aria-label="Comments on this PDF" onKeyDown={moveFocus}>
      <div className="pv-notes-head small">
        {error && !list ? (
          <span className="lf-error">
            Can’t load comments: {error}{' '}
            <button type="button" className="btn btn-ghost btn-sm" onClick={reload}>
              Retry
            </button>
          </span>
        ) : (
          <>
            <span className="muted">{!list ? 'Loading comments…' : open ? `${open} open` : 'No open comments'}</span>
            <span className="conv-head-spacer" />
            <button type="button" className="btn btn-ghost btn-sm" aria-pressed={showResolved} disabled={!resolved} title={resolved ? (showResolved ? 'Hide resolved comments' : 'Show resolved comments') : 'No resolved comments'} onClick={() => setShowResolved(!showResolved)}>
              {showResolved ? 'Hide' : 'Show'} resolved{resolved ? ` (${resolved})` : ''}
            </button>
          </>
        )}
      </div>
      <div className="pv-notes-list">
        {draft && <DraftCard draft={draft} setDraft={setDraft} post={post} />}
        {list && !shown.length && !draft && <p className="pv-notes-empty muted small">Select text in the PDF, then Highlight (H) or Comment (C). In a .tex, ⌘K asks an agent to edit the source behind it.</p>}
        {here.map(card)}
        {gone.length > 0 && (
          <>
            <p className="pv-notes-sub muted small" title="The quoted text isn’t in the PDF any more, usually because the source changed; the comment is kept">
              Text no longer in the PDF ({gone.length})
            </p>
            {gone.map(card)}
          </>
        )}
      </div>
    </div>
  )
}

export function DraftCard({ draft, setDraft, post, float = false }: { draft: PdfDraft; float?: boolean; setDraft: (d: PdfDraft | null) => void; post: (d: PdfDraft) => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => box.current?.focus(), [])
  const send = () => {
    if (!draft.text.trim() || busy) return
    setBusy(true)
    setErr(null)
    post(draft).then(
      () => setBusy(false),
      (e: unknown) => {
        setBusy(false)
        setErr(e instanceof Error ? e.message : String(e))
      }
    )
  }
  return (
    <div className={`pv-note is-draft${float ? " pv-draft-pop" : ""}`} role={float ? "dialog" : undefined} aria-label={float ? "Comment on the selection" : undefined} onMouseDown={float ? (e) => e.stopPropagation() : undefined}>
      {float && (
        <div className="pv-draft-who small">
          <MyAvatar size={20} fallback={<Icon name="chat" size={14} />} />
          <span>You</span>
        </div>
      )}
      <p className="pv-note-quote small" title={draft.anchor.quote}>
        {draft.anchor.quote}
      </p>
      <textarea
        ref={box}
        className="input pv-note-input"
        rows={3}
        placeholder="Comment on this passage"
        aria-label="Comment on the selected passage"
        data-action="local"
        value={draft.text}
        onChange={(e) => setDraft({ ...draft, text: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            send()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            setDraft(null)
          }
        }}
      />
      {err && <p className="lf-error small">Not posted: {err}</p>}
      <div className="pv-note-actions">
        <span className="muted small">{draft.lines ? linesLabel(draft.lines) : `Page ${draft.anchor.page}`}</span>
        <span className="conv-head-spacer" />
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft(null)} title="Discard this comment (Esc)">
          Cancel
        </button>
        <button type="button" className="btn btn-sm" disabled={busy || !draft.text.trim()} onClick={send} title={draft.text.trim() ? 'Post the comment (⌘Enter)' : 'Write something first'}>
          {busy ? 'Posting…' : (
            <>
              Post comment <kbd className="pv-kbd">⌘↵</kbd>
            </>
          )}
        </button>
      </div>
    </div>
  )
}

function Card({ c, gone, active, update, remove, reveal, toSource }: { c: PdfComment; gone: boolean; active: boolean; update: (c: PdfComment, patch: { text?: string; resolved?: boolean }) => Promise<void>; remove: (c: PdfComment) => void; reveal: (c: PdfComment) => void; toSource?: (lines: [number, number]) => void }) {
  const [edit, setEdit] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [active])
  const run = (p: Promise<void>) => {
    setBusy(true)
    setErr(null)
    p.then(
      () => {
        setBusy(false)
        setEdit(null)
      },
      (e: unknown) => {
        setBusy(false)
        setErr(e instanceof Error ? e.message : String(e))
      }
    )
  }
  const saveEdit = () => edit !== null && (edit.trim() || c.kind === 'highlight') && run(update(c, { text: edit }))
  return (
    <div
      ref={ref}
      data-card={c.id}
      tabIndex={0}
      className={`pv-note${active ? ' is-active' : ''}${c.resolved ? ' is-resolved' : ''}${repliedByAgent(c) ? ' is-replied' : ''}${c.kind === 'highlight' ? ' is-highlight' : ''}`}
      aria-label={`${c.kind === 'highlight' ? 'Highlight' : 'Comment'} on “${c.anchor.quote.slice(0, 60)}”`}
      onClick={(e) => !(e.target as HTMLElement).closest('button, textarea') && reveal(c)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter') {
          e.preventDefault()
          reveal(c)
        }
      }}
    >
      <p className="pv-note-quote small" title={c.anchor.quote}>
        {c.anchor.quote}
      </p>
      {edit !== null ? (
        <textarea
          autoFocus
          className="input pv-note-input"
          rows={3}
          aria-label="Edit the comment"
          data-action="local"
          value={edit}
          placeholder={c.kind === 'highlight' ? 'Add a comment to this highlight' : undefined}
          onChange={(e) => setEdit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              saveEdit()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              setEdit(null)
              ref.current?.focus()
            }
          }}
        />
      ) : (
        c.text && <p className="pv-note-text">{c.text}</p>
      )}
      {c.replies?.map((r, i) => (
        <div key={i} className="pv-note-reply">
          <p className="pv-note-text">{r.text}</p>
          <span className="muted small" title={new Date(r.at).toLocaleString()}>
            {r.by} · {when(r.at)}
          </span>
        </div>
      ))}
      {err && <p className="lf-error small">{err}</p>}
      <div className="pv-note-meta muted small">
        <span className="pv-note-by" title={new Date(c.at).toLocaleString()}>
          {c.kind === 'highlight' && !c.text ? 'Highlight' : c.by} · {when(c.at)}
        </span>
        {gone ? <span title="Not found in the current PDF">was on page {c.anchor.page}</span> : <span>p. {c.anchor.page}</span>}
      </div>
      <div className="pv-note-actions">
        {toSource && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={!c.lines} onClick={() => c.lines && toSource(c.lines)} title={c.lines ? 'Show these lines in the .tex' : 'No source line found for this text'}>
            {c.lines ? linesLabel(c.lines) : 'No source line'}
          </button>
        )}
        <span className="conv-head-spacer" />
        {edit !== null ? (
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEdit(null)} data-action="local" title="Keep it as it was (Esc)">
              Cancel
            </button>
            <button type="button" className="btn btn-sm" disabled={busy || (!edit.trim() && c.kind === 'comment')} onClick={saveEdit} title={!edit.trim() && c.kind === 'comment' ? 'A comment can’t be empty; delete it instead' : 'Save (⌘Enter)'}>
              Save
            </button>
          </>
        ) : (
          <>
            <button type="button" className="icon-btn" disabled={busy} onClick={() => setEdit(c.text)} data-action="local" aria-label={c.text ? 'Edit the comment' : 'Add a comment to this highlight'} title={c.text ? 'Edit the comment' : 'Add a comment to this highlight'}>
              <Icon name={c.text ? 'edit' : 'chat'} size={13} />
            </button>
            <button type="button" className="icon-btn" disabled={busy} onClick={() => run(update(c, { resolved: !c.resolved }))} aria-label={c.resolved ? 'Reopen' : 'Resolve'} title={c.resolved ? 'Reopen this comment' : 'Resolve: hide it from the list and the page'}>
              <Icon name={c.resolved ? 'rewind' : 'check'} size={13} />
            </button>
            <button type="button" className="icon-btn" disabled={busy} onClick={() => remove(c)} aria-label="Delete" title="Delete (you can undo)">
              <Icon name="trash" size={13} />
            </button>
          </>
        )}
      </div>
    </div>
  )
}
