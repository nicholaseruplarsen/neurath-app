import { useState } from 'react'

export function SplitDivider({ stacked, onResize, label = 'Resize split terminals' }: { stacked: boolean; onResize: (share: number | null) => void; label?: string }) {
  const [dragging, setDragging] = useState(false)
  return (
    <div
      className={`term-split${stacked ? ' is-stacked' : ''}${dragging ? ' is-dragging' : ''}`}
      role="separator"
      aria-orientation={stacked ? 'horizontal' : 'vertical'}
      aria-label={label}
      title="Drag to resize · double-click to share evenly"
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        const target = e.currentTarget
        const group = target.parentElement!
        const room = stacked ? group.getBoundingClientRect().height : group.getBoundingClientRect().width
        const start = stacked ? e.clientY : e.clientX
        target.setPointerCapture(e.pointerId)
        setDragging(true)
        const move = (ev: PointerEvent) => {
          const at = stacked ? ev.clientY : ev.clientX
          onResize((at - start) / room)
        }
        const up = () => {
          target.removeEventListener('pointermove', move)
          target.removeEventListener('pointerup', up)
          target.removeEventListener('pointercancel', up)
          setDragging(false)
        }
        target.addEventListener('pointermove', move)
        target.addEventListener('pointerup', up)
        target.addEventListener('pointercancel', up)
      }}
      onDoubleClick={() => onResize(null)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 0.1 : 0.03
        if (e.key === (stacked ? 'ArrowUp' : 'ArrowLeft')) onResize(-step)
        else if (e.key === (stacked ? 'ArrowDown' : 'ArrowRight')) onResize(step)
        else return
        e.preventDefault()
      }}
    />
  )
}
