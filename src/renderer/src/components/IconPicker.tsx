import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Button } from '@/components/ui'
import { iconFor, iconLabel, pickIcon, reloadAvatars, useAvatars, useIconUrls } from '@/data/avatars'

const PAGE = 240
const COLS = 8

export function IconPicker({ name, onClose }: { name: string; onClose: () => void }) {
  const avatars = useAvatars()
  const current = iconFor(avatars, name)
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState(PAGE)
  const [error, setError] = useState<string | null>(null)
  const [focus, setFocus] = useState(0)
  const back = useRef<Element | null>(document.activeElement)
  const grid = useRef<HTMLDivElement>(null)
  const all = avatars?.icons ?? []
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/\s+/g, '')
    return q ? all.filter((n) => n.toLowerCase().includes(q)) : all
  }, [all, query])
  const visible = matches.slice(0, shown)
  const url = useIconUrls(visible)

  useEffect(() => () => (back.current as HTMLElement | null)?.focus?.(), [])
  useEffect(() => setFocus(0), [query])

  const choose = (icon: string | null) => {
    setError(null)
    pickIcon(name, icon).then(onClose, (e: Error) => setError(`Couldn't save the icon: ${e.message}`))
  }
  const move = (to: number) => {
    const i = Math.max(0, Math.min(visible.length - 1, to))
    setFocus(i)
    if (i >= shown - COLS * 2 && shown < matches.length) setShown((s) => s + PAGE)
    requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>(`[data-i="${i}"]`)?.focus())
  }
  const keys = (e: KeyboardEvent) => {
    const d: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLS, ArrowUp: -COLS }
    if (e.key in d) move(focus + d[e.key])
    else if (e.key === 'Home') move(0)
    else if (e.key === 'End') move(visible.length - 1)
    else return
    e.preventDefault()
  }

  return (
    <div className="scrim" onMouseDown={onClose}>
      <div
        className="dialog icon-picker"
        role="dialog"
        aria-modal="true"
        aria-label={`Icon for ${name}`}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            onClose()
          }
        }}
      >
        <h2 className="dialog-title">Icon for {name}</h2>
        {!avatars ? (
          <p className="dialog-lead">Reading the icons…</p>
        ) : !all.length ? (
          <>
            <p className="dialog-lead">No icons yet. Put the classic Warcraft III icons (BTN*.png) in ~/.neurath/icons/wc3, then look again.</p>
            <div className="dialog-actions">
              <Button onClick={() => void reloadAvatars()}>Look again</Button>
              <Button onClick={onClose}>Close</Button>
            </div>
          </>
        ) : (
          <>
            <input
              className="input icon-picker-search"
              autoFocus
              placeholder={`Search ${all.length} icons`}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setShown(PAGE)
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' || e.key === 'Enter') {
                  e.preventDefault()
                  if (e.key === 'Enter' && matches.length === 1) choose(matches[0])
                  else move(0)
                }
              }}
            />
            <div
              ref={grid}
              className="icon-picker-grid"
              role="listbox"
              aria-label="Icons"
              onKeyDown={keys}
              onScroll={(e) => {
                const el = e.currentTarget
                if (el.scrollTop + el.clientHeight > el.scrollHeight - 200 && shown < matches.length) setShown((s) => s + PAGE)
              }}
            >
              {visible.map((n, i) => (
                <button
                  key={n}
                  type="button"
                  role="option"
                  data-i={i}
                  aria-selected={n === current}
                  tabIndex={i === focus ? 0 : -1}
                  className={`icon-picker-cell${n === current ? ' is-selected' : ''}`}
                  title={iconLabel(n)}
                  onClick={() => choose(n)}
                  onFocus={() => setFocus(i)}
                >
                  {url(n) ? <img src={url(n)!} alt={iconLabel(n)} draggable={false} /> : <span className="icon-picker-blank" />}
                </button>
              ))}
              {!matches.length && <p className="muted small icon-picker-empty">No icon matches “{query}”.</p>}
            </div>
            {error && <p className="icon-picker-error small">{error}</p>}
            <div className="dialog-actions">
              <span className="muted small icon-picker-now">{current ? `Now: ${iconLabel(current)}` : ''}</span>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => choose(null)}
                disabled={!avatars.picks[name]}
                title={avatars.picks[name] ? `Back to the icon ${name} gets from its name` : `${name} already wears the icon it gets from its name`}
              >
                Reset
              </button>
              <Button onClick={onClose}>Cancel</Button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
