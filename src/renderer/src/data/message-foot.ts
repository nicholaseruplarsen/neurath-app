import { useSyncExternalStore } from 'react'
import { everyVisible } from './visible'

let now = Date.now()
const listeners = new Set<() => void>()
let stopTicking: (() => void) | undefined

function subscribe(on: () => void): () => void {
  listeners.add(on)
  if (!stopTicking) {
    now = Date.now()
    stopTicking = everyVisible(() => {
      now = Date.now()
      for (const l of listeners) l()
    }, 30_000)
  }
  return () => {
    listeners.delete(on)
    if (!listeners.size) {
      stopTicking?.()
      stopTicking = undefined
    }
  }
}

export function useMinute(): number {
  return useSyncExternalStore(subscribe, () => now)
}

export function sentAgo(iso: string | null, at: number): string {
  if (!iso) return ''
  const then = Date.parse(iso)
  const s = Math.max(0, Math.floor((at - then) / 1000))
  if (s < 60) return 'Just now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  if (s < 2 * 86400) return 'Yesterday'
  const d = new Date(then)
  return (d.getFullYear() !== new Date(at).getFullYear() ? DAY_YEAR : DAY).format(d)
}

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const DAY_YEAR = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
