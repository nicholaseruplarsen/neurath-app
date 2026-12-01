import { useLayoutEffect, useRef, type RefObject } from 'react'

const snapshot = (root: HTMLElement | null) => {
  const out = new Map<string, DOMRect>()
  root?.querySelectorAll<HTMLElement>('[data-flip]').forEach((el) => out.set(el.dataset.flip!, el.getBoundingClientRect()))
  return out
}

export function useFlip(ref: RefObject<HTMLElement | null>, order: string, { duration = 'calc(var(--dur) * 1.75)', enabled = true }: { duration?: string; enabled?: boolean } = {}) {
  const last = useRef(order)
  const before = useRef<Map<string, DOMRect> | null>(null)
  if (last.current !== order) {
    last.current = order
    before.current = enabled ? snapshot(ref.current) : null
  }
  useLayoutEffect(() => {
    const old = before.current
    before.current = null
    const root = ref.current
    if (!old?.size || !root || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const moved: HTMLElement[] = []
    root.querySelectorAll<HTMLElement>('[data-flip]').forEach((el) => {
      const was = old.get(el.dataset.flip!)
      if (!was) return
      const now = el.getBoundingClientRect()
      const dx = was.left - now.left
      const dy = was.top - now.top
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return
      el.style.animation = 'none'
      el.style.transition = 'none'
      el.style.translate = `${dx}px ${dy}px`
      moved.push(el)
    })
    if (!moved.length) return
    void root.offsetWidth
    for (const el of moved) {
      el.style.transition = `translate ${duration} var(--ease)`
      el.style.translate = ''
      el.ontransitionend = (e) => {
        if (e.target !== el || e.propertyName !== 'translate') return
        el.style.transition = ''
        el.ontransitionend = null
      }
    }
  }, [order, ref])
}
