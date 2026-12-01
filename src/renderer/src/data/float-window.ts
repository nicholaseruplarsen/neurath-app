import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import type { DragProps } from '@/components/FloatingChatBits'
import { useTheme } from './theme'

const noDrag = { onPointerDown: () => undefined, onPointerMove: () => undefined, onPointerUp: () => undefined, onPointerCancel: () => undefined }
export const moveTo = window.neurath.float?.moveTo

function swallowNextClick(): void {
  const stop = (e: MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }
  window.addEventListener('click', stop, { capture: true, once: true })
  setTimeout(() => window.removeEventListener('click', stop, true), 0)
}

export function useWindowDrag(): DragProps {
  const drag = useRef<{ sx: number; sy: number; wx: number; wy: number; moved: boolean } | null>(null)
  if (!moveTo) return noDrag
  const end = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current
    drag.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    e.currentTarget.closest('.float-chat')?.classList.remove('is-moving')
    if (d?.moved) swallowNextClick()
  }
  return {
    onPointerDown: (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('button:not(.float-pick), select, textarea, a, input')) return
      drag.current = { sx: e.screenX, sy: e.screenY, wx: window.screenX, wy: window.screenY, moved: false }
    },
    onPointerMove: (e) => {
      const d = drag.current
      if (!d) return
      const dx = e.screenX - d.sx
      const dy = e.screenY - d.sy
      if (!d.moved && Math.hypot(dx, dy) < 4) return
      if (!d.moved) {
        e.currentTarget.setPointerCapture(e.pointerId)
        e.currentTarget.closest('.float-chat')?.classList.add('is-moving')
      }
      d.moved = true
      moveTo(d.wx + dx, d.wy + dy)
    },
    onPointerUp: end,
    onPointerCancel: end
  }
}

export function useWindowLook(): void {
  const [theme] = useTheme()
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  useEffect(() => {
    document.documentElement.classList.add('is-float-window')
  }, [])
}
