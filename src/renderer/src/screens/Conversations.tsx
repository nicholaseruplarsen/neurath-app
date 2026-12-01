import { useMemo, useState } from 'react'
import { Icon } from '@/components/icons'
import { Chip, Mono, ProviderIcon } from '@/components/ui'
import { clearOnEscape } from '@/data/ui'
import { usePersistentState } from '@/data/persist'
import { findTermFor, groupByFolder, recentlyUpdated, providerLabel, relativeTime, sessionHash, tildePath, useSessionSearch, useSessions, type Provider } from '@/data/sessions'
import { findOnOpen } from '@/data/find-on-open'
import { chatOpenProps } from '@/data/chat-open'

type Filter = 'all' | Provider
const FILTERS: Filter[] = ['all', 'claude-code', 'codex']

export function Conversations() {
  const { sessions, loaded } = useSessions()
  const [filter, setFilter] = usePersistentState<Filter>('conversations.filter', 'all')
  const [query, setQuery] = usePersistentState('conversations.query', '')
  const [collapsedList, setCollapsed] = usePersistentState<string[]>('conversations.collapsed', [])
  const collapsed = useMemo(() => new Set(collapsedList), [collapsedList])
  const { result: found, error: searchError } = useSessionSearch(query)
  const hits = useMemo(() => new Map((found?.hits ?? []).map((h) => [`${h.provider}:${h.id}`, h])), [found])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return sessions.filter(
      (s) =>
        (filter === 'all' || s.provider === filter) &&
        (!q || s.title.toLowerCase().includes(q) || s.id.includes(q) || (s.cwd ?? '').toLowerCase().includes(q) || hits.has(`${s.provider}:${s.id}`))
    )
  }, [sessions, filter, query, hits])

  const groups = useMemo(() => groupByFolder(shown), [shown])
  const [opening, setOpening] = useState<string | null>(null)
  const toggle = (key: string) => {
    setOpening(collapsed.has(key) ? key : null)
    setCollapsed((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  }

  const count = (p: Filter) => (p === 'all' ? sessions.length : sessions.filter((s) => s.provider === p).length)

  return (
    <div className="screen screen-conversations">
      <header className="page-head drag">
        <div className="page-kicker">
          <span>Read from this Mac's Claude Code and Codex stores · read-only</span>
        </div>
        <h1 className="page-title">Conversations</h1>
        <p className="page-sub">Opening a conversation reads its log. It never resumes, forks or sends anything.</p>
      </header>

      <div className="convs-toolbar no-drag">
        <div className="convs-filters" role="tablist">
          {FILTERS.map((f, i) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={filter === f}
              tabIndex={filter === f ? 0 : -1}
              className={`convs-filter${filter === f ? ' is-active' : ''}`}
              onClick={() => setFilter(f)}
              onKeyDown={(e) => {
                const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
                if (!step) return
                e.preventDefault()
                const next = FILTERS[(i + step + FILTERS.length) % FILTERS.length]
                setFilter(next)
                ;(e.currentTarget.parentElement?.children[FILTERS.indexOf(next)] as HTMLElement | undefined)?.focus()
              }}
            >
              {f === 'all' ? 'All' : providerLabel(f)} <span className="muted">{count(f)}</span>
            </button>
          ))}
        </div>
        <input
          aria-label="Search conversations"
          className="input convs-search"
          placeholder="Search messages, titles, session ids and folders"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={clearOnEscape(setQuery)}
        />
      </div>

      {query.trim().length >= 2 && searchError && <p className="convs-search-status is-error">Couldn’t search the messages: {searchError}</p>}
      {query.trim().length >= 2 && found && found.indexed < found.total && (
        <p className="convs-search-status muted" role="status">
          Reading messages for the first time · {found.indexed} of {found.total} sessions so far
        </p>
      )}
      {!loaded && <p className="convs-empty muted">Reading session stores…</p>}
      {loaded && shown.length === 0 && <p className="convs-empty muted">No conversations found.</p>}

      <div className="convs-groups">
        {groups.map((g) => {
          const key = g.key
          const open = !collapsed.has(key)
          return (
            <section key={key} className="convs-group" data-folder={g.folder ?? ''}>
              <button type="button" className="convs-group-head" aria-expanded={open} onClick={() => toggle(key)}>
                <Icon name="chevronRight" size={14} />
                <span className="convs-group-name">{g.name}</span>
                <span className="convs-group-path muted">{tildePath(g.folder)}</span>
                <span className="convs-group-meta muted">
                  {g.sessions.length} · {relativeTime(g.latest)}
                </span>
              </button>
              {open && (
                <ul className={`convs-list${opening === key ? ' is-opening' : ''}`}>
                  {g.sessions.map((s) => {
                    const hit = hits.get(`${s.provider}:${s.id}`)
                    return (
                      <li key={`${s.provider}:${s.id}`}>
                        <a className="convs-row" href={sessionHash(s)} data-session-id={s.id} {...(s.provider === 'claude-code' ? chatOpenProps(s.id) : {})} onClick={hit ? () => findOnOpen(s.provider, s.id, findTermFor(hit, query)) : undefined}>
                          <ProviderIcon provider={s.provider} live={recentlyUpdated(s)} />
                          <span className="convs-title">
                            {s.title}
                            {s.archived && (
                              <span className="convs-archived muted" title="Archived in the Claude app">
                                {' '}
                                · Archived
                              </span>
                            )}
                          </span>
                          <span className="convs-provider">
                            <Chip tone={s.provider === 'codex' ? 'info' : 'clay'}>{providerLabel(s.provider)}</Chip>
                          </span>
                          <span className="convs-updated muted">{relativeTime(s.updatedAt)}</span>
                          <span className="convs-id">
                            <Mono>{s.id}</Mono>
                          </span>
                          {hit?.snippets.map((sn, i) => (
                            <span key={i} className="convs-snippet">
                              <span className="convs-snippet-who">{sn.role === 'user' ? 'You' : providerLabel(s.provider)}</span>
                              {sn.text.slice(0, sn.at)}
                              <mark>{sn.text.slice(sn.at, sn.at + sn.length)}</mark>
                              {sn.text.slice(sn.at + sn.length)}
                            </span>
                          ))}
                        </a>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          )
        })}
      </div>
    </div>
  )
}
