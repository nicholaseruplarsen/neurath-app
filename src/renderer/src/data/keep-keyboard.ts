import { useEffect, useRef, type RefObject } from 'react'
import { usePhoneLayout } from './phone'

const HOLD_MS = 5000
const touch = { at: 0 }
if (typeof document !== 'undefined') document.addEventListener('pointerdown', () => void (touch.at = performance.now()), true)

export function useKeepKeyboard(box: RefObject<HTMLTextAreaElement | null>, draft: string): void {
  const phone = usePhoneLayout()
  const armed = useRef(-Infinity)
  const had = useRef(draft)
  useEffect(() => {
    if (had.current && !draft && document.activeElement === box.current) armed.current = performance.now()
    had.current = draft
  }, [draft, box])
  useEffect(() => {
    const el = box.current
    if (!phone || !el) return
    const untouched = () => performance.now() - armed.current < HOLD_MS && touch.at < armed.current
    const lost = (e: FocusEvent) => {
      if (e.relatedTarget || !untouched()) return
      requestAnimationFrame(() => {
        if (untouched() && el.isConnected && !el.disabled && (document.activeElement === document.body || document.activeElement === null)) el.focus({ preventScroll: true })
      })
    }
    el.addEventListener('blur', lost)
    return () => el.removeEventListener('blur', lost)
  }, [phone, box])
}
