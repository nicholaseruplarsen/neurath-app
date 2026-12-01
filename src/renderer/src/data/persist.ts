import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react'
import { noteSettingChange } from './history-log'

const PREFIX = 'neurath.'

const unsaved = new Map<string, unknown>()
const listeners = new Map<string, Set<(v: unknown) => void>>()

if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (!e.key?.startsWith(PREFIX)) return
    const key = e.key.slice(PREFIX.length)
    const set = listeners.get(key)
    if (!set?.size) return
    unsaved.delete(key)
    let value: unknown = null
    try {
      value = e.newValue === null ? undefined : JSON.parse(e.newValue)
    } catch {
      return
    }
    if (value === undefined) return
    for (const on of set) on(value)
  })

export function loadPersistent<T>(key: string, initial: T): T {
  if (unsaved.has(key)) return unsaved.get(key) as T
  try {
    const raw = localStorage.getItem(PREFIX + key)
    return raw === null ? initial : (JSON.parse(raw) as T)
  } catch {
    return initial
  }
}

export function updatePersistent<T>(key: string, initial: T, v: SetStateAction<T>): T {
  const t0 = performance.now()
  const prev = loadPersistent(key, initial)
  const next = typeof v === 'function' ? (v as (p: T) => T)(prev) : v
  if (next === prev) return next
  try {
    if (next === initial) localStorage.removeItem(PREFIX + key)
    else localStorage.setItem(PREFIX + key, JSON.stringify(next))
    unsaved.delete(key)
  } catch {
    unsaved.set(key, next)
  }
  for (const on of listeners.get(key) ?? []) on(next)
  noteSettingChange(key, prev, next, t0)
  return next
}

export function clearPersistent(key: string): void {
  unsaved.delete(key)
  try {
    localStorage.removeItem(PREFIX + key)
  } catch {
  }
}

export function usePersistentState<T>(key: string, initial: T): [T, (v: SetStateAction<T>) => void] {
  const [state, setState] = useState(() => ({ key, value: loadPersistent(key, initial) }))
  let current = state
  if (state.key !== key) {
    current = { key, value: loadPersistent(key, initial) }
    setState(current)
  }
  const shown = useRef(current)
  shown.current = current
  useEffect(() => {
    const on = (value: unknown) => setState((s) => (s.key === key ? { key, value: value as T } : s))
    let set = listeners.get(key)
    if (!set) listeners.set(key, (set = new Set()))
    set.add(on)
    const saved = loadPersistent(key, initial)
    if (shown.current.key === key && JSON.stringify(shown.current.value) !== JSON.stringify(saved)) setState({ key, value: saved })
    return () => {
      set.delete(on)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const set = useCallback(
    (v: SetStateAction<T>) => void updatePersistent(key, initial, v),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key]
  )
  return [current.value, set]
}

export function usePersistentSelect<T, S>(key: string, initial: T, select: (v: T) => S): S {
  const pick = () => ({ key, value: select(loadPersistent(key, initial)) })
  const [state, setState] = useState(pick)
  let current = state
  if (state.key !== key) {
    current = pick()
    setState(current)
  }
  const shown = useRef(current)
  shown.current = current
  useEffect(() => {
    const on = (value: unknown) => {
      const next = select(value as T)
      if (shown.current.key === key && Object.is(shown.current.value, next)) return
      shown.current = { key, value: next }
      setState(shown.current)
    }
    let set = listeners.get(key)
    if (!set) listeners.set(key, (set = new Set()))
    set.add(on)
    on(loadPersistent(key, initial))
    return () => {
      set.delete(on)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return current.value
}
