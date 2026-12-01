import { chatOpenProps } from '@/data/chat-open'
import { warmVisibleProfiles } from '@/data/preload'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AgentAvatar } from '@/components/AgentAvatar'
import { MessageContent } from '@/components/MessageContent'
import { AgentNotesPanel } from '@/components/AgentNotesPanel'
import { openAgentChat, profileClick, useAgentProfile } from '@/data/agent-profile'
import { ago } from '@/data/inbox'
import { IconPicker } from '@/components/IconPicker'
import { pickIcon, useAvatars } from '@/data/avatars'
import { personOf } from '../../../shared/inbox'
import '@/styles/agent-profile.css'

const STATE_LABEL: Record<string, string> = { working: 'Working', needs_you: 'Needs you', idle: 'Idle', done: 'Done' }

const statusLine = (text: string) =>
  (text
    .replace(/… \(\d+ more characters: search_messages with id "[^"]*"\)$/, '…')
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•>]|#+)\s*/, '').replace(/\*\*|__|`/g, '').trim())
    .find(Boolean) ?? '')

function FolderList({ id, dirs, onSaved }: { id: string; dirs: string[]; onSaved: () => void }) {
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const save = async (next: string[]) => {
    setBusy(true)
    setErr(null)
    try {
      await window.neurath.call('agent.setDirs', id, next)
      setDraft('')
      onSaved()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const add = () => draft.trim() && void save([...dirs, draft.trim()])
  return (
    <div className="ap-dirs">
      {dirs.length ? (
        <ul className="ap-dir-list">
          {dirs.map((d) => (
            <li key={d}>
              <span className="ap-dir" title={d}>{d}</span>
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} title={busy ? 'Saving…' : `Remove ${d} from this chat’s folders`} onClick={() => void save(dirs.filter((x) => x !== d))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <span className="muted">Only the working folder. Add another so the chat can read and edit it too.</span>
      )}
      <form className="ap-dir-add" onSubmit={(e) => (e.preventDefault(), add())}>
        <input className="input input-sm" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="/path/to/folder" aria-label="Folder to add" data-action="local" disabled={busy} />
        <button type="submit" className="btn btn-sm" disabled={busy || !draft.trim()} title={draft.trim() ? 'Add this folder; it applies from the next turn' : 'Type a folder path first'}>
          Add folder
        </button>
      </form>
      {err && <p className="ap-dir-err">{err}</p>}
    </div>
  )
}

const renameBlocked = (p: { kind: string; name: string; chat: { scope: string | null } }): string | null =>
  p.kind === 'jarvis' ? 'Jarvis keeps its name'
    : p.chat.scope ? `${p.name} is a standing orchestrator; its name is fixed`
    : p.name === 'Harness' ? 'Harness keeps its name'
    : p.kind !== 'orchestrator' ? 'Task and chat agents take their name from the people list'
    : null

function NameEdit({ id, name, blocked, onSaved }: { id: string; name: string; blocked: string | null; onSaved: () => void }) {
  const avatars = useAvatars()
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    const next = (draft ?? '').trim()
    if (!next || next === name) return setDraft(null)
    setBusy(true)
    setErr(null)
    try {
      await window.neurath.agent.renameChat(id, next)
      const keptIcon = avatars?.picks[name]
      if (keptIcon) await pickIcon(next, keptIcon).then(() => pickIcon(name, null))
      setDraft(null)
      onSaved()
    } catch (e) {
      setErr(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : String(e))
    } finally {
      setBusy(false)
    }
  }
  if (draft === null)
    return (
      <button type="button" className="ap-name-btn" data-action="local" disabled={!!blocked} title={blocked ?? `Rename ${name}`} onClick={() => (setErr(null), setDraft(name))}>
        {name}
      </button>
    )
  return (
    <form className="ap-name-form" onSubmit={(e) => (e.preventDefault(), void save())}>
      <input
        className="input ap-name-input"
        autoFocus
        value={draft}
        disabled={busy}
        aria-label="Agent name"
        data-action="local"
        maxLength={80}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => !busy && !err && void save()}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return
          e.preventDefault()
          e.stopPropagation()
          setDraft(null)
          setErr(null)
        }}
      />
      {err && <span className="ap-dir-err ap-name-err">{err}</span>}
    </form>
  )
}

export function AgentProfile({ id, onClose }: { id: string; onClose?: () => void }) {
  const [picking, setPicking] = useState(false)
  const [limit, setLimit] = useState(3)
  const { value: p, error, reload } = useAgentProfile(id, limit)
  const root = useRef<HTMLDivElement>(null)
  const canLoad = !!p && (p.recentTotal ?? 0) > p.recent.length && p.recent.length >= limit && limit < 100
  const watcher = useRef<IntersectionObserver | null>(null)
  const sentinel = useCallback(
    (el: HTMLLIElement | null) => {
      watcher.current?.disconnect()
      watcher.current = null
      if (!el || !canLoad) return
      watcher.current = new IntersectionObserver((seen) => seen.some((e) => e.isIntersecting) && setLimit((l) => Math.min(100, l + 5)), { root: root.current, rootMargin: '0px 0px 120px 0px' })
      watcher.current.observe(el)
    },
    [canLoad]
  )
  useEffect(() => (onClose ? undefined : warmVisibleProfiles()), [id, onClose])
  useEffect(() => {
    root.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const t = e.target as HTMLElement | null
      if (t?.closest('input, textarea, [contenteditable="true"]')) return
      e.preventDefault()
      if (onClose) onClose()
      else history.back()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!p)
    return (
      <div className="screen agent-profile is-message" ref={root} tabIndex={-1}>
        <p className="muted">
          {error ? (
            <>
              Can’t read this agent: {error}{' '}
              <button type="button" className="btn btn-sm" onClick={() => void reload()}>
                Retry
              </button>
            </>
          ) : (
            'Reading the agent…'
          )}
        </p>
      </div>
    )

  const after = personOf(p.name)
  const where = [p.chat.host ? `on ${p.chat.host}` : 'on this Mac', p.chat.cwd].filter(Boolean).join(' · ')
  return (
    <div className="screen agent-profile" ref={root} tabIndex={-1}>
      <header className="ap-head">
        <button
          type="button"
          className="ap-avatar-btn"
          data-action="local"
          disabled={p.kind === 'jarvis'}
          title={p.kind === 'jarvis' ? 'Jarvis is always Arthas' : `Change ${p.name}’s icon`}
          aria-label={`Change ${p.name}’s icon`}
          onClick={() => setPicking(true)}
        >
          <AgentAvatar agent={p} size={72} jarvis={p.kind === 'jarvis'} />
        </button>
        {picking && <IconPicker name={p.name} onClose={() => setPicking(false)} />}
        <div className="ap-who">
          <h1 className="ap-name">
            <NameEdit id={p.id} name={p.name} blocked={renameBlocked(p)} onSaved={() => void reload()} />
            <span className="ap-role">{p.role}</span>
          </h1>
          {p.title && <p className="ap-title">{p.title}</p>}
          <p className="ap-sub muted">
            {[after ? `after ${after}` : null, p.model, p.owner ? `${p.owner}’s` : null].filter(Boolean).join(' · ')}
          </p>
          <p className="ap-state">
            <span className={`ap-dot is-${p.state}`} aria-hidden />
            {STATE_LABEL[p.state] ?? p.state}
            {p.chat.archived && <span className="muted"> · chat archived</span>}
          </p>
        </div>
        <div className="ap-actions">
          {onClose ? (
            <button type="button" className="btn btn-primary" onClick={onClose} title="Back to the chat (Esc or ⌘.)">
              Back to chat
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => void openAgentChat(p.id)} {...chatOpenProps(p.id)} title="Open this agent’s chat">
              Open chat
            </button>
          )}
        </div>
      </header>

      <dl className="ap-facts">
        <dt>Owner</dt>
        <dd>{p.owner ?? '—'}</dd>
        {p.coordinator && (
          <>
            <dt>Started by</dt>
            <dd>
              <a href={`#/agent/${encodeURIComponent(p.coordinator.id)}`} onClick={profileClick(p.coordinator.id)}>{p.coordinator.name}</a>
            </dd>
          </>
        )}
        <dt>Chat</dt>
        <dd>
          {p.chat.title ?? p.name} <span className="muted">({p.id.slice(0, 8)})</span>
        </dd>
        <dt>Runs</dt>
        <dd>{where}</dd>
        <dt>Folders</dt>
        <dd>
          <FolderList id={p.id} dirs={p.chat.dirs ?? []} onSaved={() => void reload()} />
        </dd>
        <dt>Since</dt>
        <dd title={p.chat.createdAt}>{ago(p.chat.createdAt)} ago</dd>
      </dl>

      <AgentNotesPanel id={p.id} cwd={p.chat.cwd ?? undefined} jarvis={p.kind === 'jarvis'} />

      {p.task && (
        <section className="ap-section">
          <h2>Current task</h2>
          <p className="ap-task-title">
            {p.task.title} <span className="muted">· {p.task.state.replace('_', ' ')} · {ago(p.task.updatedAt)} ago</span>
          </p>
          {p.task.last && (
            <div className="ap-last">
              <MessageContent text={p.task.last} cwd={p.chat.cwd ?? undefined} />
            </div>
          )}
        </section>
      )}

      <section className="ap-section">
        <h2>Recent activity</h2>
        {p.recent.length ? (
          <ol className="ap-recent">
            {p.recent.map((m) => (
              <li key={m.id} className="ap-status" title={m.text}>
                <span className="ap-status-text">{statusLine(m.text)}</span>
                <span className="ap-status-meta muted">
                  {m.from.startsWith(p.name) ? `to ${m.to}` : `from ${m.from}`} · <span title={m.at}>{ago(m.at)} ago</span>
                </span>
              </li>
            ))}
            {(p.recentTotal ?? 0) > p.recent.length && (
              <li ref={sentinel} className="ap-recent-more muted">
                {canLoad ? (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLimit((l) => Math.min(100, l + 5))}>
                    Load older ({(p.recentTotal ?? 0) - p.recent.length} more)
                  </button>
                ) : limit >= 100 ? (
                  'The 100 newest are shown; search_messages has the rest.'
                ) : (
                  'Loading older…'
                )}
              </li>
            )}
          </ol>
        ) : (
          <p className="muted">No messages to or from this agent yet.</p>
        )}
      </section>
    </div>
  )
}
