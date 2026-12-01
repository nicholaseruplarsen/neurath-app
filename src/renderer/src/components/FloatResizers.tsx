import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'

import type { ResizeEdge } from '@/data/float-edges'

const RESIZE_EDGES: { edge: ResizeEdge; label: string }[] = [
  { edge: 'x', label: 'Resize the floating chat width from the right' },
  { edge: 'w', label: 'Resize the floating chat width from the left' },
  { edge: 'y', label: 'Resize the floating chat height from the bottom' },
  { edge: 'n', label: 'Resize the floating chat height from the top' },
  { edge: 'xy', label: 'Resize the floating chat from the bottom-right corner' },
  { edge: 'nw', label: 'Resize the floating chat from the top-left corner' },
  { edge: 'ne', label: 'Resize the floating chat from the top-right corner' }
]

export function FloatResizers({ onResizeDown, onResizeKey, onResetSize }: { onResizeDown: (e: ReactPointerEvent<HTMLElement>, edge: ResizeEdge) => void; onResizeKey: (e: ReactKeyboardEvent<HTMLElement>, edge: ResizeEdge) => void; onResetSize: () => void }) {
  return (
    <>
      {RESIZE_EDGES.map(({ edge, label }) => (
        <div
          key={edge}
          className={`float-resize is-${edge}`}
          role="separator"
          aria-orientation={edge === 'y' || edge === 'n' ? 'horizontal' : 'vertical'}
          aria-label={label}
          title="Drag to resize · double-click to reset"
          tabIndex={0}
          onPointerDown={(e) => onResizeDown(e, edge)}
          onKeyDown={(e) => onResizeKey(e, edge)}
          onDoubleClick={onResetSize}
        />
      ))}
    </>
  )
}
