import { useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/icons'
import { Chip } from '@/components/ui'
import { relativeTime } from '@/data/sessions'
import { newChatBlocked } from '@/data/chats'
import type { AgentStatus, ChatMatch, ChatSummary } from '../../../shared/agent'
import { plainError } from '@/data/floating-chat'

export function ChatList({
  status,
  chats,
  setChats,
  onOpen,
  onNew,
  onClose
}: {
  status: AgentStatus
  chats: ChatSummary[] | null
  setChats: (c: ChatSummary[]) => void
  onOpen: (id: string) => void
  onNew: () => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [archived, setArchived] = useState(false)
  const [matches, setMatches] = useState<ChatMatch[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null)
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => search.current?.focus(), [])

  const q = query.trim()
  useEffect(() => {
    if (!q) {
      setMatches(null)
      setSearching(false)
      return
    }
    let alive = true
    setSearching(true)
    const t = setTimeout(
      () =>
        window.neurath.agent.searchChats(q, archived).then(
          (m) => {
            if (!alive) return
            setMatches(m)
            setSearching(false)
          },
          (e: Error) => {
            if (!alive) return
            setError(plainError(e))
            setSearching(false)
          }
        ),
      200
    )
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q, archived, chats])

  const act = (p: Promise<ChatSummary[]>) =>
    p.then(
      (c) => {
        setError(null)
        setChats(c)
      },
      (e: Error) => setError(plainError(e))
    )

  const archivedCount = chats?.filter((c) => c.archived).length ?? 0
  const active = chats?.find((c) => c.active)
  const blocked = newChatBlocked(status, active)
  const shown: { chat: ChatSummary; match?: ChatMatch }[] = matches
    ? matches.map((m) => ({ chat: m.chat, match: m }))
    : (chats ?? []).filter((c) => c.archived === archived).map((chat) => ({ chat }))

  return (
    <div
      className="chat-list"
      role="region"
      aria-label="Chats"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        if (renaming) setRenaming(null)
        else onClose()
      }}
    >
      <div className="chat-list-bar">
        <Icon name="search" size={13} />
        <input
          className="input-bare"
          ref={search}
          type="search"
          aria-label="Search chats"
          placeholder={archived ? 'Search all chats, archived too' : 'Search chats by title or what was said'}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          aria-pressed={archived}
          onClick={() => setArchived(!archived)}
          title={archived ? 'Back to the chats in use' : 'Show archived chats'}
        >
          Archived{archivedCount ? ` · ${archivedCount}` : ''}
        </button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onNew} disabled={blocked !== null} title={blocked ?? 'Start a new chat, with a Claude Code session of its own'}>
          <Icon name="plus" size={12} /> New chat
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close chats" title="Close (Esc)">
          <Icon name="close" size={12} />
        </button>
      </div>
      {error && (
        <div className="chat-list-error small" role="alert">
          {error}
        </div>
      )}
      <ul className="chat-list-items">
        {!chats && <li className="chat-list-empty muted small">Reading chats…</li>}
        {chats && !q && !shown.length && <li className="chat-list-empty muted small">{archived ? 'No archived chats.' : 'No chats yet: the first message you send starts one.'}</li>}
        {q && searching && !matches && <li className="chat-list-empty muted small">Searching…</li>}
        {q && matches && !matches.length && <li className="chat-list-empty muted small">No chat{archived ? '' : ' in use'} mentions “{q}”.</li>}
        {shown.map(({ chat, match }) => (
          <ChatRow
            key={chat.id}
            chat={chat}
            match={match}
            switchBlocked={status.switchBlocked}
            renaming={renaming?.id === chat.id ? renaming.title : null}
            onRenameStart={() => setRenaming({ id: chat.id, title: chat.named ? chat.title : '' })}
            onRenameChange={(title) => setRenaming({ id: chat.id, title })}
            onRenameSave={() => {
              if (!renaming) return
              act(window.neurath.agent.renameChat(renaming.id, renaming.title))
              setRenaming(null)
            }}
            onRenameCancel={() => setRenaming(null)}
            onOpen={() => onOpen(chat.id)}
            onArchive={(a) => {
              const was = chats
              if (was) setChats(was.map((c) => (c.id === chat.id ? { ...c, archived: a } : c)))
              window.neurath.agent.archiveChat(chat.id, a).then(
                (c) => {
                  setError(null)
                  setChats(c)
                },
                (e: Error) => {
                  if (was) setChats(was)
                  setError(plainError(e))
                }
              )
            }}
            onOpenInClaude={() => window.neurath.agent.openInClaudeApp(chat.id).then(() => setError(null), (e: Error) => setError(plainError(e)))}
          />
        ))}
      </ul>
    </div>
  )
}

function ChatRow({
  chat,
  match,
  switchBlocked,
  renaming,
  onRenameStart,
  onRenameChange,
  onRenameSave,
  onRenameCancel,
  onOpen,
  onArchive,
  onOpenInClaude
}: {
  chat: ChatSummary
  match?: ChatMatch
  switchBlocked: string | null
  renaming: string | null
  onRenameStart: () => void
  onRenameChange: (title: string) => void
  onRenameSave: () => void
  onRenameCancel: () => void
  onOpen: () => void
  onArchive: (archived: boolean) => void
  onOpenInClaude: () => void
}) {
  const openBlocked = chat.active ? 'This chat is open' : switchBlocked
  const archiveBlocked = chat.archived
    ? null
    : chat.active
      ? 'This chat is open; open another chat before archiving it'
      : chat.queued || chat.failed
        ? 'This chat has messages waiting to run or that failed; let them run, or retry or discard them, first'
        : null
  const snippet = match?.snippets[0]
  return (
    <li className="chat-row" data-active={chat.active || undefined} data-chat={chat.id}>
      {renaming !== null ? (
        <form
          className="chat-row-rename"
          onSubmit={(e) => {
            e.preventDefault()
            onRenameSave()
          }}
        >
          <input
            className="input"
            autoFocus
            aria-label="Chat title"
            value={renaming}
            maxLength={200}
            placeholder="Leave empty to use its first message"
            onChange={(e) => onRenameChange(e.target.value)}
          />
          <button type="submit" className="btn btn-secondary btn-sm">
            Save
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onRenameCancel}>
            Cancel
          </button>
        </form>
      ) : (
        <button type="button" className="chat-row-open" onClick={onOpen} disabled={openBlocked !== null} title={openBlocked ?? `Open “${chat.title}”`}>
          <span className="chat-row-title">{chat.title}</span>
          <span className="chat-row-meta muted small">
            {chat.provider === 'codex' && <Chip>Codex</Chip>}
            {chat.host && <span title={`This chat lives on ${chat.host}: its turns run there, not on this Mac`}><Chip>{chat.host}</Chip></span>}
            {chat.empty ? 'Nothing sent yet' : `Updated ${relativeTime(chat.updatedAt)}`}
            {chat.active && <Chip tone="info">Open</Chip>}
            {chat.running && <Chip tone="info" dot>Working</Chip>}
            {chat.queued > 0 && <Chip>{chat.queued} queued</Chip>}
            {chat.failed > 0 && <Chip tone="danger">{chat.failed} failed</Chip>}
            {chat.archived && <Chip>Archived</Chip>}
          </span>
          {snippet && (
            <span className="chat-row-snippet small">
              {snippet.text.slice(0, snippet.at)}
              <mark>{snippet.text.slice(snippet.at, snippet.at + snippet.length)}</mark>
              {snippet.text.slice(snippet.at + snippet.length)}
            </span>
          )}
        </button>
      )}
      {renaming === null && (
        <span className="chat-row-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onOpenInClaude}
            disabled={!(chat.logged && chat.provider !== 'codex')}
            aria-label={`Open “${chat.title}” in the Claude app`}
            title={(chat.logged && chat.provider !== 'codex') ? 'Show this chat in the Claude app, on the same session: what you send in either one shows in both' : chat.provider === 'codex' ? 'This is a Codex chat' : 'Claude Code hasn’t written this chat’s session yet; send a message first'}
          >
            Open in Claude
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onRenameStart} aria-label={`Rename “${chat.title}”`} title="Rename this chat (in Neurath only; its session log is unchanged)">
            Rename
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => onArchive(!chat.archived)}
            disabled={archiveBlocked !== null}
            aria-label={`${chat.archived ? 'Unarchive' : 'Archive'} “${chat.title}”`}
            title={archiveBlocked ?? (chat.archived ? 'Bring this chat back to the list' : 'Hide this chat from the list (in Neurath only; its session log is unchanged)')}
          >
            {chat.archived ? 'Unarchive' : 'Archive'}
          </button>
        </span>
      )}
    </li>
  )
}
