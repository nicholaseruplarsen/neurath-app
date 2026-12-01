import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '@/components/icons'
import { usePresence } from '@/data/motion'
import { menuError, pickable, shortcuts, type MenuItem } from '@/data/menu'
import '@/styles/menu.css'

type Point = { x: number; y: number; above?: boolean; end?: boolean }

export function ContextMenu({ at, items, onClose, label = 'Context menu', header }: { at: Point | null; items: MenuItem[]; onClose: () => void; label?: string; header?: ReactNode }) {
  const open = useMemo(() => (at ? { at, items, header } : null), [at, items, header])
  const presence = usePresence(open)
  const restore = useRef<HTMLElement | null>(null)
  const close = useRef(onClose)
  close.current = onClose
  if (at && !restore.current) restore.current = document.activeElement as HTMLElement | null
  if (!presence.shown) return null
  const m = presence.shown
  const done = () => {
    const back = restore.current
    restore.current = null
    const held = document.activeElement
    if (held instanceof HTMLElement && held.closest('.menu')) held.blur()
    close.current()
    requestAnimationFrame(() => {
      const now = document.activeElement
      if (now && now !== document.body && !now.closest('.menu')) return
      const dialog = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')].pop()
      if (dialog) {
        if (!dialog.hasAttribute('tabindex')) dialog.tabIndex = -1
        dialog.focus({ preventScroll: true })
      } else if (back?.isConnected) back.focus({ preventScroll: true })
    })
  }
  return createPortal(<Panel key={`${m.at.x},${m.at.y}`} items={m.items} at={m.at} depth={0} label={label} header={m.header} leaving={presence.leaving} onClose={done} />, document.body)
}

function Panel({ items, at, anchor, depth, label, header, leaving, keyboard, onClose, onBack, onEnter }: {
  items: MenuItem[]
  at?: Point
  anchor?: DOMRect
  depth: number
  label: string
  header?: ReactNode
  leaving?: boolean
  keyboard?: boolean
  onClose: () => void
  onBack?: () => void
  onEnter?: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(() => (keyboard ? items.findIndex(pickable) : -1))
  const [sub, setSub] = useState<{ index: number; rect: DOMRect; keyboard: boolean } | null>(null)
  const [origin, setOrigin] = useState('top left')
  const leave = useRef<ReturnType<typeof setTimeout>>(undefined)
  const keys = shortcuts(items)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.left = el.style.top = '0px'
    const w = el.offsetWidth, h = el.offsetHeight, pad = 6
    let x: number, y: number, left = false, up = false
    if (anchor) {
      x = anchor.right + 2
      y = anchor.top - 4
      if (x + w > innerWidth - pad) { x = anchor.left - w - 2; left = true }
    } else {
      x = at!.x
      y = at!.y
      if (at!.end || x + w > innerWidth - pad) { x -= w; left = true }
      if (at!.above || y + h > innerHeight - pad) { y -= h; up = true }
    }
    el.style.left = `${Math.max(pad, Math.min(x, innerWidth - w - pad))}px`
    el.style.top = `${Math.max(pad, Math.min(y, innerHeight - h - pad))}px`
    setOrigin(`${up ? 'bottom' : 'top'} ${left ? 'right' : 'left'}`)
    el.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    if (depth > 0 || leaving) return
    const inside = (t: EventTarget | null) => t instanceof Element && !!t.closest('.menu')
    const away = (e: Event) => {
      if (!inside(e.target) && !(e.target as Element).closest?.('[data-menu-anchor]')) onClose()
    }
    const scrolled = (e: Event) => {
      if (!inside(e.target)) onClose()
    }
    document.addEventListener('pointerdown', away, true)
    window.addEventListener('blur', onClose)
    window.addEventListener('resize', onClose)
    window.addEventListener('wheel', scrolled, { capture: true, passive: true })
    return () => {
      document.removeEventListener('pointerdown', away, true)
      window.removeEventListener('blur', onClose)
      window.removeEventListener('resize', onClose)
      window.removeEventListener('wheel', scrolled, { capture: true })
    }
  }, [depth, leaving, onClose])

  useEffect(() => () => clearTimeout(leave.current), [])

  const openSub = (i: number, byKey: boolean) => {
    const row = ref.current?.querySelector<HTMLElement>(`[data-index="${i}"]`)
    if (!row) return
    clearTimeout(leave.current)
    setActive(i)
    setSub({ index: i, rect: row.getBoundingClientRect(), keyboard: byKey })
  }
  const pick = (i: number, byKey: boolean) => {
    const item = items[i]
    if (!item || !pickable(item)) return
    if (item.items?.length) return openSub(i, byKey)
    onClose()
    Promise.resolve().then(() => item.run?.()).catch(menuError)
  }
  const step = (from: number, by: number) => {
    const all = items.flatMap((it, i) => (pickable(it) ? [i] : []))
    if (!all.length) return -1
    const at = all.indexOf(from)
    if (at < 0) return by > 0 ? all[0] : all[all.length - 1]
    return all[(at + by + all.length) % all.length]
  }
  const keyOf = (item: MenuItem, i: number) => (item.key && keys.get(item.key.toLowerCase()) === i ? item.key.toUpperCase() : null)
  return (
    <>
      <div
        ref={ref}
        className={`menu${depth ? ' is-sub' : ''}${leaving ? ' is-leaving' : ''}`}
        role="menu"
        aria-label={label}
        aria-hidden={leaving || undefined}
        aria-activedescendant={active >= 0 ? `menu-${depth}-${active}` : undefined}
        tabIndex={-1}
        style={{ transformOrigin: origin, left: at?.x, top: at?.y }}
        onContextMenu={(e) => e.preventDefault()}
        onPointerEnter={onEnter}
        onPointerLeave={() => {
          if (!sub) setActive(-1)
        }}
        onKeyDown={(e) => {
          if (e.target !== ref.current) return
          e.stopPropagation()
          const k = e.key
          if (k === 'Escape' || k === 'ArrowLeft') {
            e.preventDefault()
            if (onBack) onBack()
            else if (k === 'Escape') onClose()
          } else if (k === 'Tab') {
            e.preventDefault()
            const first = ref.current?.querySelector<HTMLElement>('.navc button, .navc input')
            if (first) first.focus()
            else onClose()
          } else if (k === 'ArrowDown' || k === 'ArrowUp') {
            e.preventDefault()
            setActive((a) => step(a, k === 'ArrowDown' ? 1 : -1))
          } else if (k === 'Home' || k === 'End') {
            e.preventDefault()
            setActive(step(-1, k === 'Home' ? 1 : -1))
          } else if (k === 'ArrowRight') {
            e.preventDefault()
            if (active >= 0 && items[active]?.items?.length && pickable(items[active])) openSub(active, true)
          } else if (k === 'Enter' || k === ' ') {
            e.preventDefault()
            if (active >= 0) pick(active, true)
          } else if (k.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
            const i = keys.get(k.toLowerCase())
            const own = i === undefined ? ref.current?.querySelector<HTMLButtonElement>(`[data-menu-key="${CSS.escape(k)}"]:not(:disabled)`) : null
            if (own) {
              e.preventDefault()
              own.click()
              return
            }
            if (i === undefined) return
            e.preventDefault()
            pick(i, true)
          }
        }}
      >
        {header}
        {items.map((item, i) => (
          <div key={`${i}:${item.label}`} role="none">
            {item.separator && i > 0 && <div role="separator" className="menu-rule" />}
            {item.heading ? (
              <div className="menu-heading" role="presentation">
                {item.label}
              </div>
            ) : (
              <div
                id={`menu-${depth}-${i}`}
                data-index={i}
                role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                aria-checked={item.checked}
                aria-disabled={!pickable(item) || undefined}
                aria-haspopup={item.items?.length ? 'menu' : undefined}
                aria-expanded={item.items?.length ? sub?.index === i : undefined}
                aria-keyshortcuts={keyOf(item, i) ?? undefined}
                className={`menu-item${i === active ? ' is-active' : ''}${item.danger ? ' is-danger' : ''}${pickable(item) ? '' : ' is-disabled'}`}
                title={item.disabled}
                onPointerMove={() => {
                  if (active === i && (!item.items?.length || sub?.index === i)) return
                  clearTimeout(leave.current)
                  if (!pickable(item)) {
                    setActive(-1)
                    if (sub) leave.current = setTimeout(() => setSub(null), 180)
                    return
                  }
                  setActive(i)
                  if (item.items?.length) openSub(i, false)
                  else if (sub) leave.current = setTimeout(() => setSub(null), 180)
                }}
                onClick={() => pick(i, false)}
              >
                {item.checked !== undefined && <span className="menu-check">{item.checked && <Icon name="check" size={13} />}</span>}
                <span className="menu-label">
                  {item.label}
                  {item.hint && <span className="menu-hint">{item.hint}</span>}
                </span>
                {item.items?.length ? <Icon name="chevronRight" size={13} className="menu-more" /> : keyOf(item, i) && <kbd className="menu-key">{keyOf(item, i)}</kbd>}
              </div>
            )}
          </div>
        ))}
      </div>
      {sub && items[sub.index]?.items && !leaving && (
        <Panel
          key={sub.index}
          items={items[sub.index].items!}
          anchor={sub.rect}
          depth={depth + 1}
          keyboard={sub.keyboard}
          label={items[sub.index].label}
          onClose={onClose}
          onEnter={() => clearTimeout(leave.current)}
          onBack={() => {
            setSub(null)
            ref.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </>
  )
}
