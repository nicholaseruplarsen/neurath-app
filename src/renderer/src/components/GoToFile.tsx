import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from '@/components/icons'
import { tildePath, useSessions } from '@/data/sessions'
import { loadPersistent } from '@/data/persist'
import { projectFolders, rankFiles, rankReason, recentFiles } from '@/data/goto'
import type { FileSearch, FoundFile } from '../../../shared/files'
import { plainError } from '@/data/floating-chat'

const ASK = 200

export function GoToFile({ filesRoot, onOpen, onClose }: { filesRoot: string | null; onOpen: (hit: FoundFile) => void; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<FileSearch | null>(null)
  const [searching, setSearching] = useState(false)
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

  useEffect(() => {
    const q = query.trim()
    if (!q) {
      setResult(null)
      setSearching(false)
      setSelected(0)
      return
    }
    let alive = true
    setSearching(true)
    const t = setTimeout(
      () =>
        window.neurath.call<FileSearch>('files.search', q, ASK).then(
          (r) => {
            if (!alive) return
            setResult(r)
            setSelected(0)
            setSearching(false)
          },
          (e: Error) => {
            if (!alive) return
            setResult({ ok: false, error: plainError(e) })
            setSearching(false)
          }
        ),
      80
    )
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [query])

  const { sessions } = useSessions()
  const recent = useMemo(() => recentFiles(), [])
  const projects = useMemo(
    () => projectFolders(sessions, [loadPersistent<{ root: string | null }>('files.place', { root: null }).root, filesRoot]),
    [sessions, filesRoot]
  )
  const q = query.trim()
  const hits = useMemo(
    () => (!q ? rankFiles([], '', recent, projects) : result?.ok ? rankFiles(result.hits, q, recent, projects) : []),
    [q, result, recent, projects]
  )
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (hits.length) setSelected((s) => (s + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (hits[selected]) onOpen(hits[selected])
    } else if (e.key === 'Tab') {
      e.preventDefault()
    }
  }
  useEffect(() => {
    document.getElementById(`gtf-${selected}`)?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  return (
    <div className="gtf-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="gtf" role="dialog" aria-modal="true" aria-label="Go to file" onKeyDown={onKey}>
        <div className="gtf-bar">
          <Icon name="search" size={14} />
          <input
            className="input-bare"
            ref={input}
            role="combobox"
            aria-label="File name"
            aria-expanded={hits.length > 0}
            aria-controls="gtf-results"
            aria-activedescendant={hits.length ? `gtf-${selected}` : undefined}
            placeholder="Go to file: type part of its name"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            spellCheck={false}
          />
          {searching && <span className="muted small">Searching…</span>}
        </div>
        <ul className="gtf-results" id="gtf-results" role="listbox" aria-label="Files found">
          {!q && !hits.length && <li className="gtf-note muted small">Searches every file on this Mac by name, with fsearch. Enter opens it in the File explorer.</li>}
          {!q && hits.length > 0 && (
            <li className="gtf-note gtf-head muted small" role="presentation">
              Recently opened
            </li>
          )}
          {q && result && !result.ok && (
            <li className="gtf-note gtf-error small" role="alert">
              {result.error}
            </li>
          )}
          {q && result?.ok && !hits.length && !searching && <li className="gtf-note muted small">Nothing on this Mac is named like “{q}”.</li>}
          {hits.map((h, i) => {
            const parts = h.path.split('/')
            const name = parts.pop()
            const why = q ? rankReason(h.path, recent, projects) : null
            return (
              <li
                key={h.path}
                id={`gtf-${i}`}
                role="option"
                aria-selected={i === selected}
                className="gtf-hit"
                onMouseMove={() => setSelected(i)}
                onClick={() => onOpen(h)}
                title={h.path}
              >
                <Icon name={h.dir ? 'folder' : 'file'} size={14} />
                <span className="gtf-name">{name}</span>
                <span className="gtf-dir muted small">{tildePath(parts.join('/') || '/')}</span>
                {why && <span className="gtf-tag muted small">{why === 'recent' ? 'Recent' : 'Project'}</span>}
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
