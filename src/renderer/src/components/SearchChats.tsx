import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { ProviderIcon } from '@/components/ui'
import { AgentAvatar } from '@/components/AgentAvatar'
import { folderName, relativeTime } from '@/data/sessions'
import { useChatSearch, type ChatResult } from '@/data/search-chats'
import type { AgentName } from '@/data/inbox'
import { chatOpenProps, openChat, openSession } from '@/data/chat-open'

export function SearchChats({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const opener = useRef<Element | null>(document.activeElement)
  useEffect(() => {
    input.current?.focus()
    const back = opener.current
    return () => {
      if (back instanceof HTMLElement && back.isConnected) back.focus()
    }
  }, [])
  const { q, results, names, searching, loaded, error } = useChatSearch(query)
  useEffect(() => setSelected(0), [q])
  const open = (i: number) => {
    const r = results[i]
    if (!r) return
    onClose()
    if (r.harness && r.provider === 'claude-code') openChat(r.id)
    else openSession(r)
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (results.length) setSelected((s) => (s + (e.key === 'ArrowDown' ? 1 : results.length - 1)) % results.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      open(selected)
    } else if (e.key === 'Tab') {
      e.preventDefault()
    }
  }
  useEffect(() => {
    document.getElementById(`sc-${selected}`)?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  return (
    <div className="gtf-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="gtf" role="dialog" aria-modal="true" aria-label="Search chats" onKeyDown={onKey}>
        <div className="gtf-bar">
          <Icon name="search" size={14} />
          <input
            className="input-bare"
            ref={input}
            role="combobox"
            aria-label="Search chats"
            aria-expanded={results.length > 0}
            aria-controls="sc-results"
            aria-activedescendant={results.length ? `sc-${selected}` : undefined}
            placeholder="Search chats by agent, title, folder or what was said"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            spellCheck={false}
          />
          {searching && <span className="muted small">Searching…</span>}
        </div>
        <ul className="gtf-results" id="sc-results" role="listbox" aria-label="Chats found">
          {error && (
            <li className="gtf-note gtf-error small" role="alert">
              {error}
            </li>
          )}
          {!q && results.length > 0 && (
            <li className="gtf-note gtf-head muted small" role="presentation">
              Recent chats
            </li>
          )}
          {!q && !results.length && loaded && <li className="gtf-note muted small">No chats on this Mac yet. Start one in the Harness tab with {navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+'}N.</li>}
          {q && !results.length && !searching && <li className="gtf-note muted small">No chat matches “{q}”.</li>}
          {results.map((r, i) => (
            <ChatResultRow key={`${r.provider}:${r.id}`} id={`sc-${i}`} r={r} agent={names[r.id]} selected={i === selected} onHover={() => setSelected(i)} onOpen={() => open(i)} title={r.harness ? 'Opens in the Harness tab' : `Opens the ${r.cwd ?? ''} conversation, read-only`} />
          ))}
        </ul>
      </div>
    </div>
  )
}

export function ChatResultRow({ r, agent, selected, onHover, onOpen, id, title, extra }: { r: ChatResult; agent: AgentName | undefined; selected: boolean; onHover: () => void; onOpen: () => void; id?: string; title?: string; extra?: ReactNode }) {
  return (
    <li id={id} role="option" aria-selected={selected} className="gtf-hit sc-hit" onMouseMove={onHover} onClick={onOpen} title={title} {...(r.provider === 'claude-code' ? chatOpenProps(r.id) : {})}>
      <span className="sc-who">{agent ? <AgentAvatar agent={agent} size={18} jarvis={agent.name === 'Jarvis'} /> : <ProviderIcon provider={r.provider} size={14} />}</span>
      {r.agent && <span className="sc-agent">{r.agent}</span>}
      <span className="sc-text">
        <span className="gtf-name">{r.title}</span>
        {r.snippet && <span className="sc-snippet muted small">{r.snippet}</span>}
      </span>
      {!r.agent && <span className="gtf-dir muted small">{r.harness ? 'Harness' : folderName(r.cwd)}</span>}
      <span className="gtf-tag muted small">{relativeTime(r.updatedAt)}</span>
      {extra}
    </li>
  )
}
