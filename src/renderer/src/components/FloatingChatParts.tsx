import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '@/components/icons'
import { MessageContent } from '@/components/MessageContent'
import { ChatResultRow } from '@/components/SearchChats'
import { useChatSearch, withSegments, type ChatResult } from '@/data/search-chats'
import { folderName, tildePath, useTranscript } from '@/data/sessions'
import { lastMessages, type FloatTarget } from '@/data/floating-chat'
import { useFollowBottom } from '@/data/follow-bottom'

export function NewChatFolders({ folders, current, onPick }: { folders: string[]; current: string; onPick: (cwd: string) => void }) {
  return (
    <div className="float-new">
      <p className="float-new-lead muted small">A new chat. Your first message starts it here, without opening it in the Harness tab.</p>
      <div className="float-new-folders" role="radiogroup" aria-label="Folder to start in">
        {folders.map((f) => (
          <button key={f} type="button" role="radio" aria-checked={f === current} className={`float-new-folder${f === current ? ' is-on' : ''}`} title={tildePath(f)} onClick={() => onPick(f)}>
            <Icon name="folder" size={12} />
            <span>{folderName(f)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

export function ChatPicker({ current, onPick, onClose, onNew }: { current: FloatTarget | null; onPick: (t: FloatTarget) => void; onClose: () => void; onNew?: () => void }) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const { q, results: found, chats, names, searching, loaded, error } = useChatSearch(query)
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set())
  const results = withSegments(found, chats, open, names)
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s)
      if (!n.delete(id)) n.add(id)
      return n
    })
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => setActive(0), [q])
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest('.float-pick, [data-picker-toggle]')) onClose()
    }
    window.addEventListener('pointerdown', away, true)
    return () => window.removeEventListener('pointerdown', away, true)
  }, [onClose])
  useLayoutEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active])
  const targetOf = (r: ChatResult): FloatTarget => (r.harness ? { provider: chats.find((c) => c.id === r.id)?.provider ?? 'claude-code', id: r.id } : { provider: r.provider, id: r.id })
  const isCurrent = (r: ChatResult) => !!current && (r.id === current.id || (r.harness && chats.find((c) => c.id === r.id)?.transcriptId === current.id))
  const pick = (i: number) => results[i] && onPick(targetOf(results[i]))
  return (
    <div className="float-picker" ref={box}>
      <div className="float-picker-bar">
        <Icon name="search" size={12} />
        <input
          className="input-bare float-picker-search"
          data-action="local"
          role="combobox"
          aria-label="Find a chat"
          aria-expanded={results.length > 0}
          aria-controls="float-picker-list"
          aria-activedescendant={results.length ? `fp-${active}` : undefined}
          placeholder="Find a chat by agent, title, folder or what was said"
          autoFocus
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              if (results.length) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : results.length - 1)) % results.length)
            } else if ((e.key === 'Home' || e.key === 'End') && results.length) {
              e.preventDefault()
              setActive(e.key === 'Home' ? 0 : results.length - 1)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              pick(active)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              onClose()
              box.current?.closest('.float-card')?.querySelector<HTMLElement>('.float-pick')?.focus()
            }
          }}
        />
        {searching && <span className="muted small">Searching…</span>}
      </div>
      {onNew && (
        <button type="button" className="float-picker-new" title="Start a brand new agent here: pick its face and name" onClick={onNew}>
          <Icon name="plus" size={13} /> New chat
        </button>
      )}
      <ul className="float-picker-list" id="float-picker-list" role="listbox" aria-label="Chats" ref={list}>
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
        {!q && !results.length && loaded && <li className="gtf-note muted small">No chats on this Mac yet.</li>}
        {q && !results.length && !searching && <li className="gtf-note muted small">No chat matches “{q}”.</li>}
        {results.map((r, i) => {
          const on = isCurrent(r)
          return (
            <ChatResultRow
              key={`${r.provider}:${r.id}`}
              id={`fp-${i}`}
              r={r}
              agent={names[r.head ?? r.id]}
              selected={i === active}
              onHover={() => setActive(i)}
              onOpen={() => pick(i)}
              title={[r.agent, r.title, r.head && 'earlier part of this task', r.cwd && tildePath(r.cwd), on && 'open here'].filter(Boolean).join(' · ')}
              extra={
                <>
                  {r.earlier?.length ? (
                    <button
                      type="button"
                      className="btn-bare muted small"
                      data-action="local"
                      aria-expanded={open.has(r.id)}
                      title={open.has(r.id) ? 'Hide the earlier parts of this task' : `This task rolled over ${r.earlier.length} time${r.earlier.length === 1 ? '' : 's'}; show its earlier parts`}
                      onClick={(e) => {
                        e.stopPropagation()
                        toggle(r.id)
                      }}
                    >
                      {open.has(r.id) ? 'hide earlier' : `+${r.earlier.length} earlier`}
                    </button>
                  ) : null}
                  {r.head && <span className="muted small">earlier</span>}
                  {on && <Icon name="check" size={12} />}
                </>
              }
            />
          )
        })}
      </ul>
    </div>
  )
}

export const FloatMessages = memo(function FloatMessages({ provider, transcriptId, cwd }: { provider: FloatTarget['provider']; transcriptId: string; cwd?: string }) {
  const { transcript, loaded } = useTranscript(provider, transcriptId, 60)
  const messages = transcript ? lastMessages(transcript.items) : []
  const list = useRef<HTMLDivElement>(null)
  const last = messages.at(-1)
  const { missed, toBottom, onScroll } = useFollowBottom(list, [messages.length, last?.text], transcriptId)
  if (!loaded) return <p className="float-empty muted small">Reading the chat…</p>
  if (!messages.length) return <p className="float-empty muted small">{transcript ? 'No messages yet.' : 'Nothing written yet: the reply shows here once it starts.'}</p>
  return (
    <div className="float-messages-wrap" style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div
        className="float-messages"
        ref={list}
        onScroll={onScroll}
      >
        {messages.map((m, i) => (
          <div key={m.id ?? `${transcriptId}:${i}`} className={`float-msg is-${m.role}`}>
            {m.role === 'user' ? <p className="float-msg-text">{m.text}</p> : <MessageContent text={m.text} cwd={cwd} />}
          </div>
        ))}
      </div>
      {missed && (
        <button type="button" className="btn btn-secondary btn-sm hxl-jump" onClick={toBottom}>
          <Icon name="chevronDown" size={13} /> New activity below
        </button>
      )}
    </div>
  )
})
