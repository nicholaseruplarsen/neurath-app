import { useState } from 'react'

const PANE_MIN = 320
const KEEP_MIN = 360

export function PaneResizer({ setWidth, label, fixed, axis = 'x', min = PANE_MIN, keep = KEEP_MIN, flip, onSnap }: { setWidth: (w: number | null) => void; label: string; fixed?: boolean; axis?: 'x' | 'y'; min?: number; keep?: number; flip?: boolean; onSnap?: () => void }) {
  const [dragging, setDragging] = useState(false)
  const y = axis === 'y'
  const sign = flip ? -1 : 1
  const size = (el: Element) => (y ? el.getBoundingClientRect().height : el.getBoundingClientRect().width)
  const clamp = (w: number, pane: HTMLElement) => {
    const room = (fixed || !pane.parentElement ? (y ? window.innerHeight : window.innerWidth) : size(pane.parentElement)) - keep
    return Math.round(Math.max(min, Math.min(Math.max(min, room), w)))
  }
  const at = (e: { clientX: number; clientY: number }) => (y ? e.clientY : e.clientX)
  return (
    <div
      className={`pc-resizer${y ? ' is-y' : ''}${flip ? ' is-flip' : ''}${dragging ? ' is-dragging' : ''}`}
      role="separator"
      aria-orientation={y ? 'horizontal' : 'vertical'}
      aria-label={label}
      title="Drag to resize · double-click to reset"
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        const target = e.currentTarget
        const pane = target.parentElement!
        const start = at(e)
        const from = size(pane)
        target.setPointerCapture(e.pointerId)
        setDragging(true)
        const move = (ev: PointerEvent) => {
          const raw = from + sign * (start - at(ev))
          if (onSnap && raw < min * 0.6) {
            up()
            setWidth(Math.round(from))
            onSnap()
            return
          }
          setWidth(clamp(raw, pane))
        }
        function up() {
          target.removeEventListener('pointermove', move)
          target.removeEventListener('pointerup', up)
          target.removeEventListener('pointercancel', up)
          setDragging(false)
        }
        target.addEventListener('pointermove', move)
        target.addEventListener('pointerup', up)
        target.addEventListener('pointercancel', up)
      }}
      onDoubleClick={() => setWidth(null)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 48 : 16
        const pane = e.currentTarget.parentElement!
        const now = size(pane)
        if (e.key === (y ? 'ArrowUp' : 'ArrowLeft')) setWidth(clamp(now + sign * step, pane))
        else if (e.key === (y ? 'ArrowDown' : 'ArrowRight')) setWidth(clamp(now - sign * step, pane))
        else return
        e.preventDefault()
      }}
    />
  )
}

export function SplitResizer({ share, setShare, label, min = 0.15, max = 0.85, reset = 0.5 }: { share: number; setShare: (s: number) => void; label: string; min?: number; max?: number; reset?: number }) {
  const clamp = (s: number) => Math.max(min, Math.min(max, s))
  return (
    <div
      className="hxl-panel-resize"
      role="separator"
      aria-orientation="horizontal"
      aria-label={label}
      aria-valuenow={Math.round(share * 100)}
      aria-valuemin={Math.round(min * 100)}
      aria-valuemax={Math.round(max * 100)}
      title="Drag to resize · double-click to reset"
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        const box = e.currentTarget.parentElement?.getBoundingClientRect()
        if (!box) return
        e.preventDefault()
        const target = e.currentTarget
        target.setPointerCapture(e.pointerId)
        document.body.classList.add('is-resizing', 'is-resizing-rows')
        const move = (m: PointerEvent) => setShare(clamp((box.bottom - m.clientY) / box.height))
        const up = () => {
          target.removeEventListener('pointermove', move)
          target.removeEventListener('pointerup', up)
          target.removeEventListener('pointercancel', up)
          document.body.classList.remove('is-resizing', 'is-resizing-rows')
        }
        target.addEventListener('pointermove', move)
        target.addEventListener('pointerup', up)
        target.addEventListener('pointercancel', up)
      }}
      onDoubleClick={() => setShare(reset)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 0.1 : 0.03
        if (e.key === 'ArrowUp') setShare(clamp(share + step))
        else if (e.key === 'ArrowDown') setShare(clamp(share - step))
        else return
        e.preventDefault()
      }}
    />
  )
}
