import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { AgentAvatar, MyAvatar } from '@/components/AgentAvatar'
import { ContextMenu } from '@/components/ContextMenu'
import { Icon } from '@/components/icons'
import { usePersistentState } from '@/data/persist'
import { ago } from '@/data/notes'
import type { MenuItem } from '@/data/menu'
import { deleteComment, editComment, replyComment, resolveComment, restoreComment, type CommentDraft as Draft, type CommentUndo as Undo, type Recipient } from '@/data/kb-comments'
import { nameHue } from '../../../shared/inbox'
import type { KbComment, KbCommentEntry } from '../../../shared/kb-comments'

const ME = 'Owner'
const MOD = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+'

function Avatar({ name, size = 20 }: { name: string; size?: number }) {
  const agent = <AgentAvatar agent={{ name, hue: nameHue(name), model: null }} size={size} />
  return <span className="nc-avatar">{name === ME ? <MyAvatar size={size} fallback={agent} /> : agent}</span>
}

export function Chips({ recips, picked, already = [], toggle }: { recips: Recipient[]; picked: string[]; already?: string[]; toggle: (ref: string) => void }) {
  if (!recips.length) return null
  return (
    <div className="nc-chips" role="group" aria-label="Send to">
      <span className="muted">Send to</span>
      {recips.map((r) => {
        const sent = already.includes(r.name)
        const on = sent || picked.includes(r.ref)
        return (
          <button
            key={r.ref}
            type="button"
            className={`nc-chip${on ? ' is-on' : ''}`}
            aria-pressed={on}
            disabled={sent}
            title={sent ? `${r.name} is already in this thread and gets your replies` : on ? `Don’t send to ${r.name}` : `Send ${r.name} (${r.role}) the passage and your comment; the reply lands in this thread`}
            onClick={() => toggle(r.ref)}
          >
            {r.name}
            <span className="nc-chip-role">{r.role}</span>
          </button>
        )
      })}
    </div>
  )
}

export function Composer({ value, change, submit, cancel, placeholder, label, busyLabel, autoFocus, children }: { value: string; change: (v: string) => void; submit: () => Promise<void>; cancel: () => void; placeholder: string; label: string; busyLabel: string; autoFocus?: boolean; children?: ReactNode }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (autoFocus) ref.current?.focus()
  }, [autoFocus])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(240, el.scrollHeight)}px`
  }, [value])
  const go = async () => {
    if (!value.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      await submit()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="nc-composer">
      <textarea
        ref={ref}
        className="input nc-input"
        rows={2}
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            void go()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            cancel()
          }
        }}
      />
      {children}
      {error && <p className="nb-error nc-error">Not saved: {error}</p>}
      <div className="nc-composer-row">
        <button type="button" className="btn btn-ghost btn-sm" onClick={cancel}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary btn-sm" disabled={!value.trim() || busy} title={!value.trim() ? 'Write something first' : `${label} (${MOD}↵)`} onClick={() => void go()}>
          {busy ? busyLabel : label}
        </button>
      </div>
    </div>
  )
}

export function DraftCard({ draft, orphan, style, register, recips, active, onFocus, change, cancel, post }: { draft: Draft; orphan: boolean; style?: CSSProperties; register: (el: HTMLElement | null) => void; recips: Recipient[]; active: boolean; onFocus: () => void; change: (d: Draft) => void; cancel: () => void; post: () => Promise<void> }) {
  return (
    <section ref={register} data-thread="draft" className={`nc-card is-draft${active ? ' is-active' : ''}`} style={style} onFocus={(e) => !active && e.target.tagName === 'TEXTAREA' && onFocus()} aria-label="New comment">
      <div className="nc-head">
        <Avatar name={ME} />
        <span className="nc-name">{ME}</span>
      </div>
      {orphan && <p className="nc-orphan">The passage is no longer in the post: “{draft.anchor.quote}”</p>}
      <Composer value={draft.text} change={(text) => change({ ...draft, text })} submit={post} cancel={cancel} placeholder="Comment" label={draft.to.length ? 'Comment and send' : 'Comment'} busyLabel="Saving…" autoFocus>
        <Chips recips={recips} picked={draft.to} toggle={(ref) => change({ ...draft, to: draft.to.includes(ref) ? draft.to.filter((x) => x !== ref) : [...draft.to, ref] })} />
      </Composer>
    </section>
  )
}

function Entry({ e, onMenu, editing, saveEdit, stopEdit }: { e: KbCommentEntry; onMenu: (ev: ReactMouseEvent) => void; editing: boolean; saveEdit: (t: string) => Promise<void>; stopEdit: () => void }) {
  const [text, setText] = useState(e.text)
  return (
    <div className="nc-entry" onContextMenu={onMenu}>
      <div className="nc-head">
        <Avatar name={e.by} />
        <span className="nc-name" title={e.chat ? `${e.by}, chat ${e.chat.slice(0, 8)}` : e.by}>
          {e.by}
        </span>
        <time className="nc-time" dateTime={e.at} title={new Date(e.at).toLocaleString()}>
          {ago(e.at)}
          {e.edited ? ' · edited' : ''}
        </time>
      </div>
      {editing ? (
        <Composer value={text} change={setText} submit={() => saveEdit(text)} cancel={stopEdit} placeholder="Edit" label="Save" busyLabel="Saving…" autoFocus />
      ) : (
        e.text && <p className="nc-text">{e.text}</p>
      )}
    </div>
  )
}

export function Thread({ c, post, style, register, orphan, active, recips, onActivate, act, remove, setUndo }: { c: KbComment; post: string; style?: CSSProperties; register: (el: HTMLElement | null) => void; orphan: boolean; active: boolean; recips: Recipient[]; onActivate: () => void; act: (f: () => Promise<unknown>) => Promise<void>; remove: () => void; setUndo: (u: Undo) => void }) {
  const [reply, setReply] = usePersistentState<string>(`notes.reply.${post}.${c.id}`, '')
  const [to, setTo] = useState<string[]>([])
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; entry: KbCommentEntry | null } | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const replyRef = useRef<HTMLDivElement>(null)
  const sent = c.to.filter((r) => r.sentAt)
  const failed = c.to.filter((r) => r.error)
  const last = c.replies.at(-1) ?? c
  const waitingOn = !c.resolved && sent.length && last.by === ME ? sent.map((r) => r.name) : []
  const items = (entry: KbCommentEntry | null): MenuItem[] => {
    const e = entry ?? c
    const mine = e.by === ME
    return [
      { label: 'Reply', key: 'r', run: () => { onActivate(); requestAnimationFrame(() => replyRef.current?.querySelector('textarea')?.focus()) }, disabled: c.resolved ? 'Reopen the thread to reply' : undefined },
      { label: c.resolved ? 'Reopen thread' : 'Resolve thread', key: 'v', run: () => act(() => resolveComment(post, c.id, !c.resolved)) },
      { label: 'Edit', key: 'e', action: 'local', run: () => setEditing(e.id), disabled: mine ? undefined : `Only ${e.by} can edit this` , separator: true },
      { label: 'Copy text', key: 'c', run: () => navigator.clipboard.writeText(e.text) },
      { label: 'Copy quoted passage', run: () => navigator.clipboard.writeText(c.anchor.quote) },
      entry
        ? { label: 'Delete reply', danger: true, separator: true, disabled: mine ? undefined : `Only ${e.by} can delete this`, run: () => act(async () => { await deleteComment(post, c.id, entry.id); setUndo({ label: 'Reply deleted', run: () => restoreComment(post, c.id, entry) }) }) }
        : { label: 'Delete thread', danger: true, separator: true, run: remove }
    ]
  }
  const openMenu = (ev: ReactMouseEvent, entry: KbCommentEntry | null) => {
    ev.preventDefault()
    ev.stopPropagation()
    setMenu({ at: { x: ev.clientX, y: ev.clientY }, entry })
  }
  return (
    <section
      ref={register}
      data-thread={c.id}
      tabIndex={0}
      className={`nc-card${active ? ' is-active' : ''}${c.resolved ? ' is-resolved' : ''}${c.kind === 'highlight' ? ' is-highlight' : ''}`}
      style={style}
      aria-label={`Comment by ${c.by} on “${c.anchor.quote.slice(0, 60)}”`}
      onClick={onActivate}
      onFocus={(e) => e.target === e.currentTarget && onActivate()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) {
          e.preventDefault()
          replyRef.current?.querySelector('textarea')?.focus()
        }
      }}
    >
      <div className="nc-actions">
        <button type="button" className="icon-btn nc-icon" title={c.resolved ? 'Reopen this thread' : 'Resolve: the thread folds away'} aria-label={c.resolved ? 'Reopen thread' : 'Resolve thread'} onClick={(e) => { e.stopPropagation(); void act(() => resolveComment(post, c.id, !c.resolved)) }}>
          <Icon name={c.resolved ? 'rewind' : 'check'} size={14} />
        </button>
        <button type="button" className="icon-btn nc-icon" data-action="local" title="Thread actions" aria-label="Thread actions" aria-haspopup="menu" onClick={(e) => openMenu(e, null)}>
          <Icon name="list" size={14} />
        </button>
      </div>
      {orphan && (
        <p className="nc-orphan" title="The post changed and this passage is no longer in it">
          No longer in the post: “{c.anchor.quote.length > 160 ? `${c.anchor.quote.slice(0, 157)}…` : c.anchor.quote}”
        </p>
      )}
      {c.resolved && <p className="nc-resolved muted">Resolved by {c.resolved.by} {ago(c.resolved.at)}</p>}
      {c.kind === 'highlight' && !c.replies.length ? (
        <p className="nc-text muted">Highlight</p>
      ) : (
        <Entry e={c} onMenu={(ev) => openMenu(ev, null)} editing={editing === c.id} stopEdit={() => setEditing(null)} saveEdit={async (t) => { await editComment(post, c.id, null, t); setEditing(null); await act(async () => undefined) }} />
      )}
      {c.replies.map((r) => (
        <Entry key={r.id} e={r} onMenu={(ev) => openMenu(ev, r)} editing={editing === r.id} stopEdit={() => setEditing(null)} saveEdit={async (t) => { await editComment(post, c.id, r.id, t); setEditing(null); await act(async () => undefined) }} />
      ))}
      {(sent.length > 0 || failed.length > 0) && (
        <p className="nc-sent muted">
          {sent.length > 0 && <>Sent to {sent.map((r) => r.name).join(', ')}</>}
          {waitingOn.length > 0 && <> · waiting for a reply</>}
          {failed.map((r) => (
            <span key={r.chat} className="nb-error" title={r.error ?? ''}>
              {' '}
              Not sent to {r.name}: {r.error}
            </span>
          ))}
        </p>
      )}
      {active && !c.resolved && (
        <div ref={replyRef} onClick={(e) => e.stopPropagation()}>
          <Composer
            value={reply}
            change={setReply}
            placeholder={sent.length ? `Reply (goes to ${sent.map((r) => r.name).join(', ')})` : 'Reply'}
            label="Reply"
            busyLabel="Saving…"
            cancel={() => setReply('')}
            submit={async () => {
              await replyComment(post, c.id, reply, to)
              setReply('')
              setTo([])
              await act(async () => undefined)
            }}
          >
            <Chips recips={recips} picked={to} already={sent.map((r) => r.name)} toggle={(ref) => setTo((t) => (t.includes(ref) ? t.filter((x) => x !== ref) : [...t, ref]))} />
          </Composer>
        </div>
      )}
      <ContextMenu at={menu?.at ?? null} items={menu ? items(menu.entry) : []} onClose={() => setMenu(null)} label="Comment menu" />
    </section>
  )
}
