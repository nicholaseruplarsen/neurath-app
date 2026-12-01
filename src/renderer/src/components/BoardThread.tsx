import { chatOpenProps } from '@/data/chat-open'
import { useEffect, useRef } from 'react'
import { Icon } from '@/components/icons'
import { ActorLine, BoardError, Chips, Composer, HolderAvatar } from '@/components/BoardParts'
import { useFollowBottom } from '@/data/follow-bottom'
import { useInbox } from '@/data/inbox'
import { chatFromBoard } from '@/data/board-topics'
import { useNow } from '@/data/chat-status'
import { actorOf, boardAct, chipsOf, useBoardThread } from '@/data/board'
import type { InboxRow } from '../../../shared/inbox'
import type { BoardPost } from '../../../shared/board'

export function BoardThread({ channel, ticket, onBack }: { channel: string; ticket: string; onBack: () => void }) {
  const { value, error, reload } = useBoardThread(channel, ticket)
  const rows = useInbox()?.rows ?? []
  const postsRef = useRef<HTMLOListElement>(null)
  const backRef = useRef<HTMLButtonElement>(null)
  const posts = value?.posts ?? []
  const t = value?.task ?? null
  const now = useNow(!!t?.lease)
  useEffect(() => backRef.current?.focus(), [ticket])
  const follow = useFollowBottom(postsRef, [posts.length], ticket)
  const holder = t ? actorOf(t) : null
  return (
    <section
      className="bd-thread"
      aria-label={`Thread ${ticket}`}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault()
          onBack()
        }
      }}
    >
      <div className="bd-thread-head">
        <button ref={backRef} type="button" className="icon-btn" data-action="local" aria-label="Back to the channel" title="Back to the channel (Esc)" onClick={onBack}>
          <Icon name="arrowLeft" size={14} />
        </button>
        <span className="bd-thread-name">Thread</span>
        <span className="bd-id">{ticket}</span>
        <span className="bd-grow" />
        {t?.chat && (
          <button type="button" className="icon-btn" data-action="ui.openAgent" aria-label="Open its chat" title={`Open ${t.chatTitle ?? 'its chat'}`} onClick={() => chatFromBoard(t.chat!)} {...chatOpenProps(t.chat)}>
            <Icon name="chat" size={14} />
          </button>
        )}
        {t?.pr?.url && (
          <a className="icon-btn" href={t.pr.url} target="_blank" rel="noreferrer" aria-label={`Open PR #${t.pr.number}`} title={`Open PR #${t.pr.number}`}>
            <Icon name="external" size={13} />
          </a>
        )}
      </div>
      {!value && error ? (
        <BoardError text={error} retry={reload} />
      ) : !value ? (
        <p className="ib-empty muted small">Reading the thread…</p>
      ) : !t ? (
        <p className="ib-empty muted small">{ticket} isn’t in this channel any more.</p>
      ) : (
        <>
          <ol className="bd-feed" ref={postsRef} onScroll={follow.onScroll} aria-label="Replies">
            <li className="bd-msg-li">
              <div className="bd-msg is-root">
                <HolderAvatar holder={holder} chat={t.chat} rows={rows} />
                <span className="bd-msg-main">
                  <ActorLine holder={holder} chat={t.chat} rows={rows} at={t.createdAt} />
                  <span className="bd-msg-title">{t.title}</span>
                  {t.note && <span className="bd-msg-body">{t.note}</span>}
                  <Chips chips={chipsOf(t, now)} />
                  {t.blockedBy.length > 0 && <span className="bd-msg-via small">waits on {t.blockedBy.map((b) => (t.openBlockers.includes(b) ? b : `${b} ✓`)).join(', ')}</span>}
                </span>
              </div>
            </li>
            <li className="bd-divider small" aria-hidden>
              {posts.length ? `${posts.length} ${posts.length === 1 ? 'reply' : 'replies'}` : 'No replies yet'}
            </li>
            {posts.map((p) => (
              <Reply key={p.id} p={p} rows={rows} />
            ))}
            {value.schedules.map((f) => (
              <li key={f.id} className="bd-msg-li">
                <div className="bd-sys small is-pending">
                  Follow-up {f.id} from {f.by.name ?? f.by.id} at {new Date(f.due).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}: {f.body}
                </div>
              </li>
            ))}
          </ol>
          {follow.missed && (
            <button type="button" className="bd-jump" data-action="local" onClick={follow.toBottom}>
              <Icon name="chevronDown" size={12} /> New replies
            </button>
          )}
          <Composer draftKey={`board.draft:${ticket}`} placeholder={`Reply in ${ticket}`} label={`Reply in ${ticket}`} hint="Enter sends; claimers and watchers are woken" onSend={(body) => boardAct(channel, 'post', { ticket, body }).then(() => reload())} />
        </>
      )}
    </section>
  )
}

function Reply({ p, rows }: { p: BoardPost; rows: InboxRow[] }) {
  if (p.kind === 'system')
    return (
      <li className="bd-msg-li">
        <div className="bd-sys small">
          {p.body} · {new Date(p.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </div>
      </li>
    )
  return (
    <li className="bd-msg-li">
      <div className={`bd-msg is-${p.kind}`}>
        <HolderAvatar holder={p.from} chat={null} rows={rows} size={24} />
        <span className="bd-msg-main">
          <ActorLine holder={p.from} chat={null} rows={rows} at={p.at} extra={p.kind === 'followup' ? 'follow-up' : (p.schema ?? undefined)} />
          <span className="bd-msg-body">{p.body}</span>
          {!!p.data && typeof p.data === 'object' && <Chips chips={Object.entries(p.data as Record<string, unknown>).map(([key, v]) => ({ key, value: typeof v === 'string' ? v : JSON.stringify(v), tone: 'plain' as const }))} />}
        </span>
      </div>
    </li>
  )
}
