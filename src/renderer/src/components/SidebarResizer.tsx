import { useEffect, useState, type RefObject } from 'react'
import { SIDEBAR_MAX, SIDEBAR_MIN, SIDEBAR_WIDTH } from '@/data/sidebar-size'

export function SidebarResizer({
  sidebar,
  side,
  width,
  setWidth,
  onDrag
}: {
  sidebar: RefObject<HTMLElement | null>
  side: 'left' | 'right'
  width: number
  setWidth: (w: number) => void
  onDrag: (dragging: boolean) => void
}) {
  const [left, setLeft] = useState<number | null>(null)
  const dir = side === 'right' ? -1 : 1
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    const el = sidebar.current
    if (!el) return
    const measure = () => setLeft(el.getBoundingClientRect().width)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [sidebar])
  const clamp = (w: number) => Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w)))
  if (left === null) return null
  return (
    <div
      className={`sidebar-resizer${dragging ? ' is-dragging' : ''}`}
      style={side === 'right' ? { right: left, marginRight: -4 } : { left }}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuemin={SIDEBAR_MIN}
      aria-valuemax={SIDEBAR_MAX}
      aria-valuenow={Math.round(left)}
      title="Drag to resize · double-click to reset"
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        const target = e.currentTarget
        target.setPointerCapture(e.pointerId)
        const start = e.clientX - dir * left
        setDragging(true)
        onDrag(true)
        const move = (ev: PointerEvent) => setWidth(clamp(dir * (ev.clientX - start)))
        const up = () => {
          target.removeEventListener('pointermove', move)
          target.removeEventListener('pointerup', up)
          target.removeEventListener('pointercancel', up)
          setDragging(false)
          onDrag(false)
        }
        target.addEventListener('pointermove', move)
        target.addEventListener('pointerup', up)
        target.addEventListener('pointercancel', up)
      }}
      onDoubleClick={() => setWidth(SIDEBAR_WIDTH)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 48 : 16
        if (e.key === 'ArrowLeft') setWidth(clamp(Math.min(width, left) - dir * step))
        else if (e.key === 'ArrowRight') setWidth(clamp(Math.min(width, left) + dir * step))
        else if (e.key === 'Home') setWidth(SIDEBAR_MIN)
        else if (e.key === 'End') setWidth(SIDEBAR_MAX)
        else return
        e.preventDefault()
      }}
    />
  )
}
