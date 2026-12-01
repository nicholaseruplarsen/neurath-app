import { useEffect, type CSSProperties, type KeyboardEvent } from 'react'
import { NAV_SWATCHES, previewNavColor as preview, saveNavColor as save, useNavColorMap, type NavPart } from '@/data/nav-colors'
import '@/styles/nav-colors.css'

const focusables = (el: Element | null | undefined) => (el ? [...el.querySelectorAll<HTMLElement>('button:not(:disabled), input')] : [])

export function NavColorMenu({ route, label, onClose }: { route: string; label: string; onClose: () => void }) {
  const colors = useNavColorMap()
  useEffect(() => () => {
    preview(route, 'icon', null)
    preview(route, 'text', null)
  }, [route])
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const now = document.activeElement as HTMLElement | null
    const all = focusables(e.currentTarget)
    const row = now?.closest('.navc-row')
    const inRow = focusables(row)
    const r = inRow.indexOf(now as HTMLElement)
    const go = (el: HTMLElement | null | undefined) => {
      e.preventDefault()
      e.stopPropagation()
      el?.focus()
    }
    if (e.key === 'Escape') {
      go(null)
      onClose()
    } else if (e.key === 'ArrowRight') go(inRow[(r + 1) % inRow.length])
    else if (e.key === 'ArrowLeft') go(inRow[(r - 1 + inRow.length) % inRow.length])
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('.navc-row')]
      const next = rows[rows.indexOf(row as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1)]
      const there = focusables(next)
      if (there.length) go(there[Math.min(r, there.length - 1)])
      else if (e.key === 'ArrowDown') go(e.currentTarget.closest<HTMLElement>('.menu'))
      else go(undefined)
    } else if (e.key === 'Tab') go(all[(all.indexOf(now as HTMLElement) + (e.shiftKey ? -1 : 1) + all.length) % all.length])
    else e.stopPropagation()
  }
  const has = !!(colors[`${route}:icon`] || colors[`${route}:text`])
  return (
    <div className="navc" role="group" aria-label={`Colors for ${label}`} onKeyDown={onKey}>
      {(['icon', 'text'] as NavPart[]).map((part) => {
        const now = colors[`${route}:${part}`] ?? null
        const custom = !!now && !NAV_SWATCHES.some(([h]) => h === now)
        return (
          <div key={part} className="navc-row" role="radiogroup" aria-label={`${label} ${part} color`}>
            <span className="navc-name">{part === 'icon' ? 'Icon' : 'Text'}</span>
            {([[null, 'Default color'], ...NAV_SWATCHES] as [string | null, string][]).map(([hex, name]) => (
              <button
                key={name}
                type="button"
                role="radio"
                aria-checked={now === hex}
                className={`navc-sw${hex ? '' : ' is-auto'}${now === hex ? ' is-on' : ''}`}
                style={hex ? ({ '--sw': hex } as CSSProperties) : undefined}
                title={name}
                aria-label={name}
                onPointerEnter={() => preview(route, part, hex ?? 'currentColor')}
                onPointerLeave={() => preview(route, part, null)}
                onFocus={() => preview(route, part, hex ?? 'currentColor')}
                onBlur={() => preview(route, part, null)}
                onClick={() => save(route, part, hex)}
              />
            ))}
            <label className={`navc-sw is-custom${custom ? ' is-on' : ''}`} title="Custom color" style={custom ? ({ '--sw': now } as CSSProperties) : undefined}>
              <input type="color" aria-label={`Custom ${part} color`} value={now ?? '#888888'} onChange={(e) => save(route, part, e.target.value)} />
            </label>
          </div>
        )
      })}
      <div className="navc-row navc-foot">
        <button
          type="button"
          className="navc-reset"
          disabled={!has}
          title={has ? `Back to the default colors for ${label}` : `${label} already has its default colors`}
          onClick={() => {
            save(route, 'icon', null)
            save(route, 'text', null)
          }}
        >
          Reset colors
        </button>
      </div>
      <div role="separator" className="menu-rule" />
    </div>
  )
}
