import { useSyncExternalStore } from 'react'
import { everyVisible } from './visible'

export interface ApiCredits { active: boolean; since: string | null; resetAt: string | null; resetText: string; spentUsd: number; turns: number; unpriced?: number; capUsd: number | null }

const load = () => window.neurath.call<ApiCredits>('settings.apiCredits')
export const usd = (x: number) => `$${x < 10 ? x.toFixed(2) : x.toFixed(1)}`
const clock = (iso: string) => new Date(iso).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })

const SAVED = 'neurath.apiCredits'
const EVERY_MS = 60_000
const listeners = new Set<() => void>()
let credits: ApiCredits | null = (() => {
  try {
    return JSON.parse(localStorage.getItem(SAVED) ?? 'null') as ApiCredits | null
  } catch {
    return null
  }
})()
let fetchedAt = 0
let fetching = false
let stopPolling: (() => void) | null = null

function refresh(): void {
  if (fetching || Date.now() - fetchedAt < EVERY_MS - 1000) return
  fetching = true
  load().then(
    (v) => {
      fetchedAt = Date.now()
      fetching = false
      if (JSON.stringify(v) === JSON.stringify(credits)) return
      credits = v
      try {
        localStorage.setItem(SAVED, JSON.stringify(v))
      } catch {}
      for (const l of listeners) l()
    },
    () => void (fetching = false)
  )
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange)
  if (!stopPolling) {
    setTimeout(refresh, 0)
    stopPolling = everyVisible(refresh, EVERY_MS)
  }
  return () => {
    listeners.delete(onChange)
    if (listeners.size || !stopPolling) return
    stopPolling()
    stopPolling = null
  }
}

export function useApiCredits(): ApiCredits | null {
  const value = useSyncExternalStore(subscribe, () => credits)
  return value?.active ? value : null
}

export function backIn(iso: string | null, now: number): string {
  if (!iso) return 'Back on subscription when the limit resets'
  const min = Math.round((Date.parse(iso) - now) / 60_000)
  if (min <= 0) return 'Back on subscription from the next turn'
  if (min < 60) return `Back on subscription in ${min} min`
  const h = Math.round(min / 60)
  if (h < 24) return `Back on subscription in ${h} hr`
  const d = Math.floor(min / 1440)
  return `Back on subscription in ${d} day${d === 1 ? '' : 's'} ${Math.round((min % 1440) / 60)} hr`
}

export function creditsTitle(c: ApiCredits): string {
  return [
    `Subscription limit reached${c.since ? ` at ${clock(c.since)}` : ''}; chats run on paid Anthropic API credits.`,
    `${usd(c.spentUsd)} over ${c.turns} turn${c.turns === 1 ? '' : 's'} since then${c.capUsd ? `, of a ${usd(c.capUsd)} cap` : ''}.`,
    c.unpriced ? `${c.unpriced} turn${c.unpriced === 1 ? '' : 's'} not priced (no earlier session total to subtract), so not counted.` : '',
    c.resetAt && `Back to the subscription at ${clock(c.resetAt)}${c.resetText ? ` (resets ${c.resetText})` : ''}.`
  ]
    .filter(Boolean)
    .join(' ')
}
