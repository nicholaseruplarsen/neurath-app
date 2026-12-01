import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from '@/components/icons'
import { kbSearch, useKbIndex } from '@/data/notes'
import { FIND_POST_EVENT, isFindPostKey, preparePosts, rankPosts, recentPosts, showPost, startingPosts } from '@/data/find-post'
import { plainError } from '@/data/floating-chat'
import type { KbHit, KbPostInfo } from '../../../shared/kb'

type Row = { post: KbPostInfo; head?: string; snippet?: string; tag?: string }

const mod = () => (navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+')

export function FindPostHost({ enabled }: { enabled: boolean }) {
  const [shown, setShown] = useState<{ query?: string } | null>(null)
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (isFindPostKey(e)) {
        e.preventDefault()
        setShown((s) => (s ? null : {}))
      } else if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key.toLowerCase() === 'k' || e.key.toLowerCase() === 'p')) setShown(null)
    }
    const onOpen = (e: Event) => setShown({ query: (e as CustomEvent<{ query?: string }>).detail?.query })
    window.addEventListener('keydown', onKey)
    window.addEventListener(FIND_POST_EVENT, onOpen)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener(FIND_POST_EVENT, onOpen)
    }
  }, [enabled])
  return enabled && shown ? <FindPost initial={shown.query} onClose={() => setShown(null)} /> : null
}

export function FindPost({ initial, onClose }: { initial?: string; onClose: () => void }) {
  const [query, setQuery] = useState(initial ?? '')
  const [selected, setSelected] = useState(0)
  const [body, setBody] = useState<{ q: string; hits: KbHit[]; error: string | null } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const opener = useRef<Element | null>(document.activeElement)
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
    const back = opener.current
    return () => {
      if (back instanceof HTMLElement && back.isConnected && !window.location.hash.startsWith('#/notes')) back.focus()
    }
  }, [])

  const index = useKbIndex()
  const posts = useMemo(() => index.value?.posts ?? [], [index.value])
  const prepared = useMemo(() => preparePosts(posts), [posts])
  const recent = useMemo(() => recentPosts(), [])
  const q = query.trim()
  const regex = /^\/.+\/[a-z]*$/.test(q)

  useEffect(() => {
    if (!q) return setBody(null)
    let alive = true
    const t = setTimeout(
      () =>
        kbSearch(q).then(
          (hits) => alive && setBody({ q, hits, error: null }),
          (e: Error) => alive && setBody({ q, hits: [], error: plainError(e) })
        ),
      120
    )
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q])

  const rows = useMemo<Row[]>(() => {
    if (!q) {
      const s = startingPosts(posts, recent)
      return [...s.recent.map((p, i) => ({ post: p, head: i === 0 ? 'Recently opened' : undefined })), ...s.updated.map((p, i) => ({ post: p, head: i === 0 ? 'Recently changed' : undefined }))]
    }
    const named = regex ? [] : rankPosts(prepared, q, recent)
    const seen = new Set(named.map((p) => p.id))
    const byId = new Map(posts.map((p) => [p.id, p]))
    const inText: Row[] = []
    if (body?.q === q)
      for (const h of body.hits) {
        const p = byId.get(h.id)
        if (!p || seen.has(h.id)) continue
        seen.add(h.id)
        inText.push({ post: p, snippet: h.snippet, tag: h.field === 'body' ? 'In text' : undefined })
      }
    return [...named.map((p) => ({ post: p })), ...inText]
  }, [q, regex, prepared, posts, recent, body])

  useEffect(() => setSelected(0), [q])
  useEffect(() => {
    document.getElementById(`fpo-${selected}`)?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const open = (r: Row | undefined) => {
    if (!r) return
    showPost(r.post.id)
    onClose()
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || (e.ctrlKey && (e.key === 'n' || e.key === 'p'))) {
      e.preventDefault()
      const down = e.key === 'ArrowDown' || e.key === 'n'
      if (rows.length) setSelected((s) => (s + (down ? 1 : rows.length - 1)) % rows.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      open(rows[selected])
    } else if (e.key === 'Tab') {
      e.preventDefault()
    }
  }

  const searchingText = !!q && body?.q !== q
  return (
    <div className="gtf-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="gtf fpo" role="dialog" aria-modal="true" aria-label="Find a post" onKeyDown={onKey}>
        <div className="gtf-bar">
          <Icon name="search" size={14} />
          <input
            className="input-bare"
            ref={input}
            role="combobox"
            aria-label="Post title, path or text"
            aria-expanded={rows.length > 0}
            aria-controls="fpo-results"
            aria-activedescendant={rows.length ? `fpo-${selected}` : undefined}
            placeholder="Find a post: title, path (neurath/agent…) or words in it"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            spellCheck={false}
          />
          {searchingText && <span className="muted small">Searching text…</span>}
          <kbd className="fpo-kbd muted small">{mod()}L</kbd>
        </div>
        <ul className="gtf-results" id="fpo-results" role="listbox" aria-label="Posts found">
          {!index.value && (
            <li className={`gtf-note small${index.error ? ' gtf-error' : ' muted'}`} role={index.error ? 'alert' : undefined}>
              {index.error ? `Can’t reach the knowledge base: ${index.error}` : 'Opening the knowledge base…'}
            </li>
          )}
          {index.value?.error && <li className="gtf-note gtf-error small" role="alert">Can’t open the knowledge base at {index.value.root}: {index.value.error}</li>}
          {index.value && !index.value.error && !posts.length && <li className="gtf-note muted small">No posts yet. Agents write them with kb_write.</li>}
          {body?.q === q && body.error && <li className="gtf-note gtf-error small" role="alert">Text search failed: {body.error}</li>}
          {q && posts.length > 0 && !rows.length && !searchingText && <li className="gtf-note muted small">No post matches “{q}”. Try fewer letters, or /a regex/.</li>}
          {rows.map((r, i) => (
            <li key={r.post.id} role="presentation">
              {r.head && <div className="gtf-note gtf-head muted small">{r.head}</div>}
              <div id={`fpo-${i}`} role="option" aria-selected={i === selected} className="gtf-hit fpo-hit" onMouseMove={() => i !== selected && setSelected(i)} onClick={() => open(r)} title={r.post.summary || r.post.title}>
                <Icon name="file" size={14} />
                <span className="fpo-main">
                  <span className="fpo-title">{r.post.title}</span>
                  {r.snippet && <span className="fpo-snippet muted small">{r.snippet}</span>}
                </span>
                <span className="gtf-dir muted small fpo-path">{r.post.id}</span>
                {r.tag && <span className="gtf-tag muted small">{r.tag}</span>}
              </div>
            </li>
          ))}
        </ul>
        <div className="fpo-foot muted small">↑↓ to move · Enter opens it in Research › Tracks · Esc closes</div>
      </div>
    </div>
  )
}
