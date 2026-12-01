import { useLayoutEffect, useRef, type RefObject } from 'react'
import { opening } from './opening'

function token(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

export function useSlide<T extends HTMLElement>(ref: RefObject<T | null>, key: unknown, fade?: RefObject<HTMLElement | null>): { before: () => void } {
  const from = useRef<DOMRect | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    const was = from.current
    from.current = null
    if (!el || !was || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const now = el.getBoundingClientRect()
    const dx = was.left - now.left
    if (Math.abs(dx) < 1) return
    const timing = { duration: parseFloat(token('--dur', '160ms')) * 1.5, easing: token('--ease', 'ease-out') }
    el.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], timing)
    fade?.current?.animate([{ opacity: 0 }, { opacity: 1 }], timing)
  }, [key])
  return {
    before: () => {
      from.current = ref.current?.getBoundingClientRect() ?? null
    }
  }
}

const SHIFT_MAX_ROWS = 20
let timingSeen: KeyframeAnimationOptions | null = null
const shiftTiming = () => (timingSeen ??= { duration: parseFloat(token('--dur', '160ms')) * 2, easing: token('--ease', 'ease-out') })

export function useListShift<T extends HTMLElement>(ref: RefObject<T | null>, keys: string[]): void {
  const tops = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      const el = ref.current
      if (!el) return
      const rows = Array.from(el.children) as HTMLElement[]
      if (opening() || rows.length > SHIFT_MAX_ROWS) return void (tops.current = new Map())
      const next = new Map<string, number>()
      for (const r of rows) if (r.dataset.key) next.set(r.dataset.key, r.offsetTop)
      const prev = tops.current
      tops.current = next
      if (!prev.size || matchMedia('(prefers-reduced-motion: reduce)').matches) return
      const timing = shiftTiming()
      for (const r of rows) {
        const key = r.dataset.key ?? ''
        const was = prev.get(key)
        const now = next.get(key)
        if (was === undefined) r.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], timing)
        else if (now !== undefined && Math.abs(was - now) >= 1) r.animate([{ transform: `translateY(${was - now}px)` }, { transform: 'none' }], timing)
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [keys.join(' ')])
}

export const ROLL_SETTLE_MS = 450
