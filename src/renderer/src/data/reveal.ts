import { useSyncExternalStore } from 'react'
import type { SearchMatch } from '../../../shared/sessions'

export interface Reveal {
  index: number
  field: SearchMatch['field']
  end: number
  seq: number
}

let current: Reveal | null = null
let seq = 0
const listeners = new Set<() => void>()

export function requestReveal(r: Omit<Reveal, 'seq'> | null): void {
  current = r && { ...r, seq: ++seq }
  for (const fn of listeners) fn()
}

const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function useReveal(index: number | undefined): Reveal | null {
  return useSyncExternalStore(subscribe, () => (current && current.index === index ? current : null))
}

export function useRevealIn(indices: number[]): Reveal | null {
  const key = indices.join(',')
  return useSyncExternalStore(subscribe, () => (current && key.split(',').includes(String(current.index)) ? current : null))
}
