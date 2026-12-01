import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

export const EXIT_MS = 120

export function usePresence<T>(value: T | null | undefined | false | '', ms = EXIT_MS): { shown: T | null; leaving: boolean } {
  const [last, setLast] = useState<T | null>(value ? value : null)
  useEffect(() => {
    if (value) {
      setLast(value)
      return
    }
    const t = setTimeout(() => setLast(null), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return value ? { shown: value, leaving: false } : { shown: last, leaving: last !== null }
}

const FRAMES = {
  rise: [{ opacity: 0, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }],
  drop: [{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }],
  pop: [{ opacity: 0, transform: 'scale(0.92)' }, { opacity: 1, transform: 'none' }],
  fade: [{ opacity: 0 }, { opacity: 1 }]
} satisfies Record<string, Keyframe[]>

let timing: { duration: number; easing: string } | null = null
const motionTiming = () => {
  if (timing) return timing
  const s = getComputedStyle(document.documentElement)
  timing = { duration: (parseFloat(s.getPropertyValue('--dur')) || 160) * 0.9, easing: s.getPropertyValue('--ease').trim() || 'ease-out' }
  return timing
}

export function useMotionOn(ref: RefObject<HTMLElement | null>, value: unknown, kind: keyof typeof FRAMES, { onMount = false }: { onMount?: boolean } = {}) {
  const last = useRef<unknown>(onMount ? NOT_YET : value)
  useLayoutEffect(() => {
    if (Object.is(last.current, value)) return
    last.current = value
    const el = ref.current
    if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    el.animate(FRAMES[kind], motionTiming())
  }, [ref, value, kind])
}
const NOT_YET = Symbol('not yet')
