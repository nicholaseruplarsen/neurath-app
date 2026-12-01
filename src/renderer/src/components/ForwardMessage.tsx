import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from '@/components/icons'
import { AgentAvatar } from '@/components/AgentAvatar'
import { useInbox } from '@/data/inbox'
import { clockTime } from '@/data/sessions'
import type { ForwardAsk } from '@/data/forward'

export function ForwardMessage({ ask, onClose }: { ask: ForwardAsk; onClose: () => void }) {
  const inbox = useInbox()
  const [query, setQuery] = useState('')
  const [note, setNote] = useState('')
  const [selected, setSelected] = useState(0)
  const [state, setState] = useState<{ busy?: boolean; error?: string; sent?: string }>({})
  const input = useRef<HTMLInputElement>(null)
  const opener = useRef<Element | null>(document.activeElement)
  useEffect(() => {
    input.current?.focus()
    const back = opener.current
    return () => {
      if (back instanceof HTMLElement && back.isConnected) back.focus()
    }
  }, [])
  const q = query.trim().toLowerCase()
  const agents = useMemo(
    () =>
      (inbox?.rows ?? []).filter(
        (r) => r.state !== 'done' && r.id !== ask.origin && (!q || r.name.toLowerCase().includes(q) || r.role.toLowerCase().includes(q) || (r.doing ?? '').toLowerCase().includes(q) || (r.group ?? '').toLowerCase().includes(q))
      ),
    [inbox, q, ask.origin]
  )
  useEffect(() => setSelected(0), [q])
  useEffect(() => {
    document.getElementById(`fw-${selected}`)?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  const send = async (i: number) => {
    const to = agents[i]
    if (!to || state.busy || state.sent) return
    setState({ busy: true })
    try {
      await window.neurath.call('agent.forward', { to: to.id, note, provider: ask.provider, chat: ask.chat, index: ask.index, origin: ask.origin, text: ask.text, from: ask.from, at: ask.at ?? null })
      setState({ sent: to.name })
      setTimeout(onClose, 700)
    } catch (e) {
      const said = e instanceof Error ? e.message : String(e)
      setState({ error: /unknown backend method/i.test(said) ? 'The running backend doesn’t have Forward yet: it gets it when it next restarts. Nothing was sent.' : said.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') })
    }
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target === input.current) {
      e.preventDefault()
      if (agents.length) setSelected((s) => (s + (e.key === 'ArrowDown' ? 1 : agents.length - 1)) % agents.length)
    } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      e.preventDefault()
      void send(selected)
    }
  }
  const time = ask.at ? clockTime(ask.at) : null
  const to = agents[selected]
  return (
    <div className="gtf-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="gtf fw" role="dialog" aria-modal="true" aria-label="Forward message" onKeyDown={onKey}>
        <div className="fw-quote small">
          <span className="muted">
            Forward {ask.from}’s message{time ? `, ${time}` : ''}
          </span>
          <span className="fw-quote-text">{ask.text.trim() || '(images only)'}</span>
        </div>
        <div className="gtf-bar">
          <Icon name="search" size={14} />
          <input
            className="input-bare"
            ref={input}
            role="combobox"
            aria-label="Forward to"
            aria-expanded={agents.length > 0}
            aria-controls="fw-results"
            aria-activedescendant={agents.length ? `fw-${selected}` : undefined}
            placeholder="Forward to… (an agent’s name, role or work)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            spellCheck={false}
          />
        </div>
        <ul className="gtf-results" id="fw-results" role="listbox" aria-label="Agents">
          {!inbox && <li className="gtf-note muted small">Loading agents…</li>}
          {inbox && !agents.length && <li className="gtf-note muted small">{q ? `No open agent matches “${query.trim()}”.` : 'No other open agents.'}</li>}
          {agents.map((r, i) => (
            <li key={r.id} id={`fw-${i}`} role="option" aria-selected={i === selected} className="gtf-hit sc-hit" onMouseMove={() => setSelected(i)} onClick={() => void send(i)} title={`Forward to ${r.name}`}>
              <span className="sc-who">
                <AgentAvatar agent={r} size={18} jarvis={r.kind === 'jarvis'} />
              </span>
              <span className="sc-agent">{r.name}</span>
              <span className="gtf-tag muted small fw-role">{r.role}</span>
              <span className="sc-text">{r.doing && <span className="sc-snippet muted small">{r.doing}</span>}</span>
              {r.group && <span className="gtf-tag muted small">{r.group}</span>}
            </li>
          ))}
        </ul>
        <div className="fw-foot">
          <input className="input" aria-label="Note" placeholder="Add a note (optional)" value={note} onChange={(e) => setNote(e.target.value)} readOnly={state.busy || !!state.sent} />
          <button type="button" className="btn" disabled={!to || state.busy || !!state.sent} title={to ? undefined : 'Pick an agent first'} onClick={() => void send(selected)}>
            {state.sent ? 'Sent' : state.busy ? 'Forwarding…' : to ? `Forward to ${to.name}` : 'Forward'}
          </button>
        </div>
        {state.error && <p className="gtf-note gtf-error small" role="alert">{state.error}</p>}
        {state.sent && <p className="gtf-note muted small" role="status">Forwarded to {state.sent}.</p>}
      </div>
    </div>
  )
}
