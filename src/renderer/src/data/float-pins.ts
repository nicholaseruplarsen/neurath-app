import { useEffect } from 'react'
import { loadPersistent, updatePersistent } from './persist'
import { FLOAT_INITIAL, type FloatState } from './floating-chat'

export const FLOAT_PINS_KEY = 'floatingChat.pins'
export const FLOAT_PIN_MAX = 9
export const pinStateKey = (id: string): string => `floatingChat.pin:${id}`

const mod = () => (navigator.platform.startsWith('Mac') ? '⌥⌘' : 'Ctrl+Alt+')
export const pinShortcut = (slot: number): string | null => (slot >= 1 && slot <= FLOAT_PIN_MAX ? `${mod()}${slot}` : null)

export const floatWindowId = (): string | null => {
  const m = /^#\/float\/([^/?]+)/.exec(window.location.hash)
  return m ? decodeURIComponent(m[1]) : null
}

export function useOsPinWindow(id: string, open: boolean, name: string, slot: number): boolean {
  const os = window.neurath.float
  useEffect(() => {
    if (!os) return
    if (open) void os.open(id, name, slot)
    else if (os.warm) void os.warm(id, name, slot)
    else void os.close(id)
  }, [os, open, id, name, slot])
  useEffect(() => () => void (isFloatPinned(id) || os?.destroy?.(id)), [os, id])
  useEffect(() => os?.onClosed((closed) => void (closed === id && setPinnedOpen(id, false))), [os, id])
  return !!os
}

export const floatPins = (): string[] => loadPersistent<string[]>(FLOAT_PINS_KEY, [])
export const isFloatPinned = (id: string): boolean => floatPins().includes(id)

export function pinFloat(id: string, on: boolean): string[] {
  if (on && !floatPins().includes(id) && floatPins().length >= FLOAT_PIN_MAX) throw new Error(`Up to ${FLOAT_PIN_MAX} chats can be pinned (one per ${mod()}1–${FLOAT_PIN_MAX}): unpin one first`)
  const pins = updatePersistent<string[]>(FLOAT_PINS_KEY, [], (p) => (on ? (p.includes(id) ? p : [...p, id]) : p.filter((x) => x !== id)))
  if (on) setPinnedOpen(id, true)
  return pins
}

export function repinFloat(from: string, to: string): void {
  updatePersistent<string[]>(FLOAT_PINS_KEY, [], (p) => p.map((x) => (x === from ? to : x)))
  setPinnedOpen(to, true)
}

export function pinnedOpen(id: string): boolean {
  const s = loadPersistent<FloatState>(pinStateKey(id), FLOAT_INITIAL)
  return s.open && !s.minimized
}

export function setPinnedOpen(id: string, open?: boolean): { open: boolean } {
  const want = open ?? !pinnedOpen(id)
  updatePersistent<FloatState>(pinStateKey(id), FLOAT_INITIAL, (s) => ({ ...s, open: want, minimized: false }))
  return { open: want }
}

const slotOf = (e: KeyboardEvent): number => {
  if (!(e.metaKey || e.ctrlKey) || !e.altKey || e.shiftKey) return 0
  const m = /^Digit([1-9])$/.exec(e.code)
  return m ? Number(m[1]) : 0
}

export function usePinKeys(): void {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const slot = slotOf(e)
      const id = slot ? floatPins()[slot - 1] : undefined
      if (!id || e.repeat) return
      e.preventDefault()
      e.stopPropagation()
      setPinnedOpen(id)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [])
}
