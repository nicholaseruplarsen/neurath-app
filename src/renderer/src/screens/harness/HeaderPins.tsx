import type { KeyboardEvent } from 'react'
import { usePins } from '@/data/pins'
import { requestFocus } from '@/data/requests'
import { clockTime } from '@/data/sessions'

export function HeaderPins({ chat, session }: { chat: string; session: string }) {
  const pins = usePins(chat)
  const newest = [...pins].reverse()
  const keys = (e: KeyboardEvent<HTMLUListElement>) => {
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('.hxl-pin')]
    const at = all.indexOf(document.activeElement as HTMLElement)
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : step && at >= 0 ? Math.min(all.length - 1, Math.max(0, at + step)) : -1
    if (to < 0) return
    e.preventDefault()
    all[to]?.focus()
    all[to]?.scrollIntoView({ block: 'nearest' })
  }
  return (
    <div className="hxl-cd-agents hxl-cd-pins" aria-label={`Pinned messages (${pins.length})`}>
      <p className="hxl-pins-head muted">Pinned{pins.length ? ` · ${pins.length}` : ''}</p>
      {!pins.length ? (
        <p className="muted">No pinned messages. Pin one from its menu to keep it here.</p>
      ) : (
        <ul className="hxl-pins-list" onKeyDown={keys}>
          {newest.map((p) => (
            <li key={p.index}>
              <button
                type="button"
                className="hxl-pin"
                title={`${p.from ? `${p.from}${p.at ? ` · ${clockTime(p.at)}` : ''}\n` : ''}${p.text || `Message ${p.index}`}\n\nClick to jump to it`}
                onClick={() => requestFocus(session, p.index)}
              >
                {p.text || `Message ${p.index}`}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
