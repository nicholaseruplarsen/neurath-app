import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

interface Caret {
  start: number
  end: number
  focused: boolean
  at: number
}

const FRESH_MS = 10 * 60_000
const storageKey = (key: string) => `neurath.caret.${key}`

function read(key: string): Caret | null {
  try {
    return JSON.parse(sessionStorage.getItem(storageKey(key)) ?? 'null') as Caret | null
  } catch {
    return null
  }
}

function write(key: string, c: Omit<Caret, 'at'>): void {
  try {
    sessionStorage.setItem(storageKey(key), JSON.stringify({ ...c, at: Date.now() }))
  } catch {
  }
}

export function useCaretMemory(key: string, box: RefObject<HTMLTextAreaElement | HTMLInputElement | null>): void {
  const restored = useRef<{ el: Element; key: string } | null>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el || el.disabled || (restored.current?.el === el && restored.current.key === key)) return
    restored.current = { el, key }
    const c = read(key)
    if (!c || Date.now() - c.at > FRESH_MS) return
    const len = el.value.length
    if (c.focused && (document.activeElement === document.body || document.activeElement === null)) el.focus({ preventScroll: true })
    if (document.activeElement === el) el.setSelectionRange(Math.min(c.start, len), Math.min(c.end, len))
  })
  useEffect(() => {
    const el = box.current
    if (!el) return
    const save = () => write(key, { start: el.selectionStart ?? 0, end: el.selectionEnd ?? 0, focused: document.activeElement === el })
    const blur = () => queueMicrotask(() => el.isConnected && document.hasFocus() && save())
    const kinds = ['select', 'keyup', 'pointerup', 'input', 'focus'] as const
    for (const k of kinds) el.addEventListener(k, save)
    el.addEventListener('blur', blur)
    return () => {
      for (const k of kinds) el.removeEventListener(k, save)
      el.removeEventListener('blur', blur)
    }
  }, [key, box])
}
