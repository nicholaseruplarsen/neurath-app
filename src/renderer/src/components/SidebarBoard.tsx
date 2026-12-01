import { useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Icon } from '@/components/icons'
import { ContextMenu } from '@/components/ContextMenu'
import { ActorLine, BoardError, Chips, Composer, HolderAvatar } from '@/components/BoardParts'
import { useInbox } from '@/data/inbox'
import { useFollowBottom } from '@/data/follow-bottom'
import { type MenuItem } from '@/data/menu'
import { useNow } from '@/data/chat-status'
import { activityOf, actorOf, boardAct, chipsOf, useBoardViews, warmThread } from '@/data/board'
import { chatFromBoard, topicFeed, topicItemId, type TopicItem, type TopicKey } from '@/data/board-topics'
import type { InboxRow } from '../../../shared/inbox'
import type { BoardPost, BoardTask } from '../../../shared/board'

const TASK_CMD = /^\/task\s+/i

const callError = (e: Error) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export function BoardFeed({ boards, lead, topic, feedRef, onOpen }: { boards: string[]; lead: string; topic: TopicKey; feedRef: React.RefObject<HTMLOListElement | null>; onOpen: (id: string) => void }) {
  const { value, error, reload } = useBoardViews(boards)
  const rows = useInbox()?.rows ?? []
  const [focused, setFocused] = useState('')
  const [menuAt, setMenuAt] = useState<{ x: number; y: number; item: TopicItem & { kind: 'thread' } } | null>(null)
  const [failed, setFailed] = useState('')
  const now = useNow(!!value?.some((v) => v.tasks.some((t) => t.lease)))
  const feed = value ? topicFeed(value, topic) : []
  const last = feed[feed.length - 1]
  const follow = useFollowBottom(feedRef, [feed.length, last ? last.at : ''], `${lead}:${topic}`)
  const current = feed.find((i) => topicItemId(i) === focused) ? focused : last ? topicItemId(last) : ''
  const act = (action: string, board: string, t: BoardTask) =>
    boardAct(board, action, { ticket: t.id }).then(
      () => {
        setFailed('')
        void reload()
      },
      (e: Error) => setFailed(callError(e))
    )
  const keys = (e: ReactKeyboardEvent<HTMLOListElement>) => {
    const at = feed.findIndex((i) => topicItemId(i) === (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id)
    let to = -1
    if (e.key === 'ArrowDown') to = Math.min(feed.length - 1, at + 1)
    else if (e.key === 'ArrowUp') to = Math.max(0, at - 1)
    else if (e.key === 'Home') to = 0
    else if (e.key === 'End') to = feed.length - 1
    else return
    e.preventDefault()
    const i = feed[to]
    if (!i) return
    setFocused(topicItemId(i))
    feedRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(topicItemId(i))}"]`)?.focus()
  }
  const menu = (i: TopicItem & { kind: 'thread' }): MenuItem[] => [
    { label: 'Open Thread', action: 'local', run: () => (warmThread(i.board, i.task), onOpen(topicItemId(i))) },
    { label: 'Open Chat', action: 'ui.openAgent', run: () => i.task.chat && chatFromBoard(i.task.chat), disabled: i.task.chat ? undefined : 'No chat works on it yet' },
    { label: 'Copy ID', action: 'local', run: () => navigator.clipboard.writeText(i.task.id) },
    { separator: true, label: '' },
    { label: 'Release Claim', run: () => act('release', i.board, i.task), disabled: i.task.lease ? undefined : 'Nobody holds a claim on it' },
    { label: 'Mark Done', run: () => act('complete', i.board, i.task), disabled: i.task.column === 'done' ? 'It is done' : undefined }
  ]
  const send = (body: string) => {
    const title = body.replace(TASK_CMD, '')
    const call = TASK_CMD.test(body) ? boardAct(lead, 'add', { title }) : boardAct(lead, 'post', { body })
    return call.then(() => reload())
  }
  if (!value && error) return <BoardError text={error} retry={reload} />
  if (!value) return <p className="ib-empty muted small">Reading #{topic}…</p>
  return (
    <>
      <ContextMenu at={menuAt} onClose={() => setMenuAt(null)} label={menuAt ? `${menuAt.item.task.id} ${menuAt.item.task.title}` : 'Thread'} items={menuAt ? menu(menuAt.item) : []} />
      {error && <p className="bd-note small" role="status">Not updated: {error}</p>}
      {failed && (
        <p className="bd-note small is-error" role="alert">
          {failed}
        </p>
      )}
      <div className="bd-feed-wrap">
        <ol className="bd-feed" ref={feedRef} onKeyDown={keys} onScroll={follow.onScroll} aria-label={`#${topic} messages`}>
          {!feed.length && <li className="ib-empty muted small">{topic === 'general' ? 'Nothing here yet. Agents post and open threads with the board tool or `npm run board`; write below, or `/task title` to open one.' : `No tickets in #${topic} right now.`}</li>}
          {feed.map((i) =>
            i.kind === 'thread' ? (
              <ThreadMsg key={topicItemId(i)} id={topicItemId(i)} t={i.task} rows={rows} now={now} current={current === topicItemId(i)} onFocus={() => setFocused(topicItemId(i))} onWarm={() => warmThread(i.board, i.task)} onOpen={() => onOpen(topicItemId(i))} onMenu={(x, y) => setMenuAt({ x, y, item: i })} />
            ) : (
              <PostMsg key={topicItemId(i)} p={i.post} rows={rows} current={current === topicItemId(i)} onFocus={() => setFocused(topicItemId(i))} />
            )
          )}
        </ol>
        {follow.missed && (
          <button type="button" className="bd-jump" data-action="local" onClick={follow.toBottom}>
            <Icon name="chevronDown" size={12} /> New messages
          </button>
        )}
      </div>
      <Composer draftKey={`board.draft:#${lead}:${topic}`} placeholder={`Message #${topic}`} label={`Message #${topic}`} hint="Enter sends. /task title opens a thread agents can claim." onSend={send} />
    </>
  )
}

function ThreadMsg({ id, t, rows, now, current, onFocus, onWarm, onOpen, onMenu }: { id: string; t: BoardTask; rows: InboxRow[]; now: number; current: boolean; onFocus: () => void; onWarm: () => void; onOpen: () => void; onMenu: (x: number, y: number) => void }) {
  const holder = actorOf(t)
  const reply = t.lastPost
  return (
    <li className="bd-msg-li">
      <button
        type="button"
        className="bd-msg is-thread"
        data-id={id}
        data-action="local"
        data-done={t.column === 'done' || undefined}
        tabIndex={current ? 0 : -1}
        onFocus={() => (onWarm(), onFocus())}
        onMouseEnter={onWarm}
        onClick={() => (onWarm(), onOpen())}
        onContextMenu={(e) => {
          e.preventDefault()
          onMenu(e.clientX, e.clientY)
        }}
        title={`Open ${t.id}'s thread`}
      >
        <HolderAvatar holder={holder} chat={t.chat} rows={rows} />
        <span className="bd-msg-main">
          <ActorLine holder={holder} chat={t.chat} rows={rows} at={activityOf(t)} />
          <span className="bd-msg-title">
            <span className="bd-id">{t.id}</span> {t.title}
          </span>
          {t.note && <span className="bd-msg-body is-clamp">{t.note}</span>}
          <Chips chips={chipsOf(t, now)} />
          {t.posts > 0 && reply && (
            <span className="bd-replies">
              <span className="bd-replies-n">
                {t.posts} {t.posts === 1 ? 'reply' : 'replies'}
              </span>
              <span className="bd-replies-last">
                {reply.from.name ?? reply.from.id}: {reply.body}
              </span>
            </span>
          )}
        </span>
      </button>
    </li>
  )
}

function PostMsg({ p, rows, current, onFocus }: { p: BoardPost; rows: InboxRow[]; current: boolean; onFocus: () => void }) {
  if (p.kind === 'system')
    return (
      <li className="bd-msg-li">
        <div className="bd-sys small" data-id={`post:${p.id}`} tabIndex={current ? 0 : -1} onFocus={onFocus}>
          {p.body}
        </div>
      </li>
    )
  return (
    <li className="bd-msg-li">
      <div className="bd-msg" data-id={`post:${p.id}`} tabIndex={current ? 0 : -1} onFocus={onFocus}>
        <HolderAvatar holder={p.from} chat={null} rows={rows} />
        <span className="bd-msg-main">
          <ActorLine holder={p.from} chat={null} rows={rows} at={p.at} extra={p.kind === 'followup' ? 'follow-up' : (p.schema ?? undefined)} />
          <span className="bd-msg-body">{p.body}</span>
        </span>
      </div>
    </li>
  )
}
