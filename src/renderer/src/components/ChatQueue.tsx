import { useRef, useState } from 'react'
import { useMotionOn } from '@/data/motion'
import { PendingText } from '@/components/ReplyQuote'
import { AttachmentChip, AttachmentImages, AttachmentList } from '@/components/Attachments'
import { CopyButton } from '@/components/MessageContent'
import { Icon } from '@/components/icons'
import { HopSlot } from '@/components/SendHops'
import { useInThisTurn } from '@/data/in-this-turn'
import { nonceOfQueued } from '@/data/send-trace'
import { MyAvatar } from '@/components/AgentAvatar'
import { fromAgentsOnly } from '../../../shared/envelope'
import { sentAgo, useMinute } from '@/data/message-foot'
import { clockTime } from '@/data/sessions'
import type { AgentStatus, FailedMessage, QueuedMessage } from '../../../shared/agent'
import { plainError } from '@/data/floating-chat'
import { usePersistentState } from '@/data/persist'
import { useTickWhen } from '@/data/chat-status'
import { waitText, type Wait } from '@/data/queued-label'
import { discardAll, failedPreview, retryAll, sharedReason } from '@/data/failed'

function WaitLabel({ label, wait }: { label: string; wait?: Wait }) {
  const now = useTickWhen(!!wait?.why && wait.since !== null, (t) => Math.floor(t / 1000) * 1000)
  const text = wait ? waitText(wait, now) : label
  return <span className="msg-sent-text" title={text}>{text}</span>
}

function useRun() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = <T,>(call: () => Promise<T>, then: (v: T) => void) => {
    setBusy(true)
    setError(null)
    call().then(
      (v) => {
        setBusy(false)
        then(v)
      },
      (e: Error) => {
        setBusy(false)
        setError(plainError(e))
      }
    )
  }
  return { busy, error, run }
}

export function PendingHead() {
  return (
    <div className="t-msg-label small t-env-label">
      <b className="t-env-name">Owner</b>
      <MyAvatar size={20} />
    </div>
  )
}

export function QueuedItem({
  message: q,
  label,
  wait,
  editable,
  sendNow,
  interrupt,
  stalled,
  appear = true,
  onStatus,
  chat
}: {
  chat?: string | null
  message: QueuedMessage
  label: string
  wait?: Wait
  editable: boolean
  sendNow?: { blocked: string | null }
  interrupt?: () => Promise<unknown>
  stalled?: boolean
  appear?: boolean
  onStatus: (s: AgentStatus) => void
}) {
  const [editing, setEditing] = useState<{ text: string; attachments: QueuedMessage['attachments'] } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useMotionOn(ref, q.id, 'drop', { onMount: appear })
  const { busy, error, run: start } = useRun()
  const inTurn = useInThisTurn(chat, q.text, nonceOfQueued(q.id)) && !q.handed
  const relayed = !!q.text.trim() && fromAgentsOnly(q.text)
  const run = (call: () => Promise<AgentStatus>, after?: () => void) =>
    start(call, (s) => {
      after?.()
      onStatus(s)
    })
  return (
    <div ref={ref} className={`t-msg ${relayed ? 't-msg-relay t-msg-incoming' : 't-msg-owner'} hxl-queued`} data-id={q.id} data-editing={editing ? true : undefined} data-stalled={stalled || undefined}>
      {!relayed && <PendingHead />}
      {!editing && <AttachmentImages attachments={q.attachments} />}
      {(editing || q.text || q.attachments.some((a) => a.kind !== 'image')) && <div className="t-msg-body">
        {editing ? (
          <>
            <textarea
              className="input hxl-queued-edit"
              aria-label="Edit queued message"
              value={editing.text}
              rows={3}
              autoFocus
              onChange={(e) => setEditing({ ...editing, text: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  setEditing(null)
                }
              }}
            />
            {editing.attachments.length > 0 && (
              <div className="att-list">
                {editing.attachments.map((a) => (
                  <AttachmentChip key={a.id} attachment={a} onRemove={() => setEditing({ ...editing, attachments: editing.attachments.filter((x) => x.id !== a.id) })} />
                ))}
              </div>
            )}
            <div className="hxl-queued-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy || (!editing.text.trim() && !editing.attachments.length)}
                title={!editing.text.trim() && !editing.attachments.length ? 'A message needs text or an attachment; remove it instead' : 'Save changes'}
                onClick={() =>
                  run(
                    () => window.neurath.agent.update(q.id, editing.text, editing.attachments.map(({ id, name }) => ({ id, name }))),
                    () => setEditing(null)
                  )
                }
              >
                Save
              </button>
            </div>
          </>
        ) : (
          <>
            {q.text && <PendingText text={q.text} />}
            <AttachmentList attachments={q.attachments.filter((a) => a.kind !== 'image')} />
          </>
        )}
      </div>}
      <div className="hxl-queued-foot">
        {inTurn ? (
          <span className="muted small msg-sent" title="Claude has this message; it reads it at its next step">
            <Icon name="checks" size={14} />
            In this turn
          </span>
        ) : (
          <HopSlot chat={chat} text={q.text} label={label} nonce={nonceOfQueued(q.id)}>
            <span className="muted small msg-sent">
              <Icon name="check" size={14} />
              <WaitLabel label={label} wait={wait} />
            </span>
          </HopSlot>
        )}
        {!editable && !inTurn && interrupt && (
          <span className="hxl-queued-actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={busy}
              onClick={() => start(interrupt, () => undefined)}
              title="Stop what Claude Code is doing now (what it did so far is kept) and send this message next"
            >
              Interrupt and send
            </button>
          </span>
        )}
        {editable && !inTurn && !editing && (
          <span className="hxl-queued-actions">
            {sendNow && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy || sendNow.blocked !== null}
                onClick={() => run(() => window.neurath.agent.sendNow(q.id))}
                title={sendNow.blocked ?? 'Stop the current reply (what it did so far is kept) and send this now'}
              >
                {stalled ? 'Interrupt and send' : 'Send now'}
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing({ text: q.text, attachments: q.attachments })} aria-label="Edit queued message">
              Edit
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run(() => window.neurath.agent.remove(q.id))} aria-label="Remove queued message">
              Remove
            </button>
          </span>
        )}
      </div>
      {error && (
        <p className="hxl-queued-error small" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

const FADE_MS = 160

export function FailedSummary({
  failed,
  canEdit,
  onEdit,
  onStatus
}: {
  failed: FailedMessage[]
  canEdit: boolean
  onEdit: (m: FailedMessage) => void
  onStatus: (s: AgentStatus) => void
}) {
  const [open, setOpen] = usePersistentState('failed.expanded', false)
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set())
  const [gone, setGone] = useState<Set<string>>(() => new Set())
  const [confirm, setConfirm] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useMotionOn(ref, 'failed', 'drop', { onMount: true })
  const shown = failed.filter((f) => !gone.has(f.id))
  if (!shown.length) return null
  const mark = (setter: typeof setLeaving, ids: string[], add: boolean) =>
    setter((s) => {
      const n = new Set(s)
      for (const id of ids) {
        if (add) n.add(id)
        else n.delete(id)
      }
      return n
    })
  const discard = (ids: string[]) => {
    setError(null)
    setConfirm(null)
    mark(setLeaving, ids, true)
    setTimeout(() => mark(setGone, ids, true), FADE_MS)
    void discardAll(ids).then(({ status, refused, error }) => {
      if (refused.length) {
        mark(setLeaving, refused, false)
        mark(setGone, refused, false)
      }
      if (error) setError(plainError(error))
      if (status) onStatus(status)
    })
  }
  const retry = (ids: string[]) => {
    setError(null)
    setConfirm(null)
    setBusy(true)
    mark(setLeaving, ids, true)
    retryAll(ids).then(
      (s) => {
        setBusy(false)
        mark(setGone, ids, true)
        if (s) onStatus(s)
      },
      (e: Error) => {
        setBusy(false)
        mark(setLeaving, ids, false)
        setError(plainError(e))
      }
    )
  }
  const ids = shown.map((f) => f.id)
  const ranAny = shown.some((f) => f.ran)
  const self = shown.filter((f) => f.retryAt)
  const n = shown.length
  const selfNote = self.length ? ` · ${self.length === n ? (n === 1 ? 'retries' : 'they retry') : `${self.length} from agents retry`} by ${self.length === 1 ? 'itself' : 'themselves'} at ${clockTime(self[0].retryAt!)}` : ''
  return (
    <div ref={ref} className="hxl-failsum" role="group" aria-label={`${n} messages not completed`} data-leaving={shown.every((f) => leaving.has(f.id)) || undefined}>
      <div className="hxl-failsum-head">
        <button type="button" className="hxl-failsum-toggle" aria-expanded={open} onClick={() => setOpen(!open)} title={open ? 'Hide the messages' : 'Show each message'}>
          <Icon name="chevronRight" size={13} className="hxl-failsum-chev" />
          <span className="hxl-failsum-title">
            {n} {n === 1 ? 'message' : 'messages'} not completed
          </span>
          <span className="hxl-failsum-reason" title={[...new Set(shown.map((f) => f.error))].join('\n')}>
            · {sharedReason(shown)}
            {selfNote}
          </span>
        </button>
        {confirm === 'all' ? (
          <span className="hxl-failed-confirm" role="alert">
            <span className="small">Some may already have run; sending again can repeat it.</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirm(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => retry(ids)}>
              Retry all anyway
            </button>
          </span>
        ) : (
          <span className="hxl-queued-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => discard(ids)} title="Throw all of them away">
              Discard all
            </button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} title={busy ? 'Sending them again…' : 'Send all of them again, oldest first'} onClick={() => (ranAny ? setConfirm('all') : retry(ids))}>
              Retry all
            </button>
          </span>
        )}
      </div>
      {open && (
        <ul className="hxl-failsum-list">
          {shown.map((f) => (
            <FailedLine
              key={f.id}
              message={f}
              leaving={leaving.has(f.id)}
              busy={busy}
              canEdit={canEdit}
              confirming={confirm === f.id}
              onConfirm={(on) => setConfirm(on ? f.id : null)}
              onRetry={() => retry([f.id])}
              onDiscard={() => discard([f.id])}
              onEdit={() => {
                mark(setGone, [f.id], true)
                onEdit(f)
              }}
            />
          ))}
        </ul>
      )}
      {error && (
        <p className="hxl-queued-error small" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

function FailedLine({
  message: f,
  leaving,
  busy,
  canEdit,
  confirming,
  onConfirm,
  onRetry,
  onDiscard,
  onEdit
}: {
  message: FailedMessage
  leaving: boolean
  busy: boolean
  canEdit: boolean
  confirming: boolean
  onConfirm: (on: boolean) => void
  onRetry: () => void
  onDiscard: () => void
  onEdit: () => void
}) {
  const [full, setFull] = useState(false)
  const p = failedPreview(f.text)
  const line = [p.title, p.body].filter(Boolean).join(' — ') || (f.attachments.length ? `${f.attachments.length} attachment${f.attachments.length === 1 ? '' : 's'}` : '(empty)')
  return (
    <li className="hxl-failsum-item" data-leaving={leaving || undefined} data-id={f.id}>
      <div className="hxl-failsum-row">
        <button
          type="button"
          className="hxl-failsum-line"
          aria-expanded={full}
          onClick={() => setFull(!full)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && full) {
              e.preventDefault()
              setFull(false)
            }
          }}
          title={full ? 'Hide the full message' : `${line}\n\n${f.error}\n\nClick for the full message`}
        >
          <b className="hxl-failsum-from">{p.from}</b>
          <span className="hxl-failsum-preview">{line}</span>
          {f.at && <span className="hxl-failsum-time">{clockTime(f.at)}</span>}
        </button>
        {confirming ? (
          <span className="hxl-failed-confirm" role="alert">
            <span className="small">It may already have run.</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onConfirm(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={onRetry}>
              Send again
            </button>
          </span>
        ) : (
          <span className="hxl-queued-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={onDiscard} aria-label="Discard this message">
              Discard
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={!canEdit || busy} title={canEdit ? 'Move it into the message box to change it' : 'Send or clear the message box first'} onClick={onEdit}>
              Edit
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} title={f.retryAt ? `Send it again now (it retries by itself at ${clockTime(f.retryAt)})` : 'Send it again'} onClick={() => (f.ran ? onConfirm(true) : onRetry())}>
              Retry
            </button>
          </span>
        )}
      </div>
      {full && (
        <div className="hxl-failsum-full">
          <p className="hxl-failed-error">{f.error}</p>
          {f.ran && <p className="small muted">The agent had this message when it failed, so it may already have run commands or edited files.</p>}
          {f.text && <p className="hxl-failed-text">{f.text}</p>}
          <AttachmentList attachments={f.attachments} />
        </div>
      )}
    </li>
  )
}

export function MessageFoot({
  time,
  agent,
  latest,
  getText,
  rewind,
  fork
}: {
  time: string | null
  agent: string
  latest: boolean
  getText: () => Promise<string>
  rewind: (() => Promise<unknown>) | string
  fork: (() => Promise<unknown>) | string
}) {
  const now = useMinute()
  const [confirming, setConfirming] = useState(false)
  const { busy, error, run: start } = useRun()
  const run = (call: () => Promise<unknown>) => start(call, () => setConfirming(false))
  return (
    <span className="msg-foot" data-latest={latest || undefined}>
      <span className="msg-seen" title={`Picked up by ${agent}${time ? ` · ${clockTime(time)}` : ''}`}>
        <Icon name="checks" size={14} />
        <span className="sr-only">Picked up · </span>
        {sentAgo(time, now)}
      </span>
      <span className="msg-dot" aria-hidden>
        ·
      </span>
      <CopyButton icon getText={getText} />
      {confirming ? (
        <span className="msg-confirm" role="alert">
          <span className="small">Rewind here? Later messages leave this chat; files stay as they are.</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirming(false)}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy || typeof rewind === 'string'} onClick={() => typeof rewind !== 'string' && run(rewind)}>
            Rewind
          </button>
        </span>
      ) : (
        <button
          type="button"
          className="btn btn-ghost btn-sm copy-icon"
          aria-label="Rewind to here"
          title={typeof rewind === 'string' ? rewind : 'Rewind to here: drop this message and everything after it, and edit it in the message box'}
          disabled={typeof rewind === 'string' || busy}
          onClick={() => setConfirming(true)}
        >
          <Icon name="rewind" size={13} />
        </button>
      )}
      <button
        type="button"
        className="btn btn-ghost btn-sm copy-icon"
        aria-label="Fork from here"
        title={typeof fork === 'string' ? fork : 'Fork from here: a new chat with the conversation before this message, and this message in its composer to edit; this one stays as it is'}
        disabled={typeof fork === 'string' || busy}
        onClick={() => typeof fork !== 'string' && run(fork)}
      >
        <Icon name="branch" size={13} />
      </button>
      {error && <span className="small msg-error">{error}</span>}
    </span>
  )
}
