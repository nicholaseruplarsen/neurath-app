import { useEffect, useState } from 'react'

export interface LiveHeld {
  worktree: string
  branch: string
  reasons: string[]
  clashes?: string[]
  waits?: string[]
  since: string
}

const SHOW_AFTER_MS = 8000

export function useLiveHeld(): LiveHeld[] {
  const [held, setHeld] = useState<LiveHeld[]>([])
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const hot = import.meta.hot
    if (!hot) return
    const on = (h: LiveHeld[]): void => {
      setHeld(Array.isArray(h) ? h : [])
      setNow(Date.now())
    }
    hot.on('neurath:live-held', on)
    hot.send('neurath:live-held?')
    return () => hot.off('neurath:live-held', on)
  }, [])
  const age = (h: LiveHeld): number => now - (Date.parse(h.since) || now)
  const wait = Math.min(...held.map((h) => SHOW_AFTER_MS - age(h)).filter((ms) => ms > 0))
  useEffect(() => {
    if (!Number.isFinite(wait)) return
    const t = setTimeout(() => setNow(Date.now()), wait + 50)
    return () => clearTimeout(t)
  }, [wait])
  return held.filter((h) => age(h) >= SHOW_AFTER_MS)
}

export function liveHeldTitle(held: LiveHeld[]): string {
  const one = (h: LiveHeld): string => {
    const name = h.worktree.split('/').pop() || h.worktree
    const mins = Math.round((Date.now() - Date.parse(h.since)) / 60_000)
    const how = mins >= 1 ? `for ${mins} min` : 'for a few seconds'
    const who = `${h.branch}${name !== h.branch ? ` (${name})` : ''}`
    const lines = h.reasons.length ? [`${who}: some saves held back ${how}:`, ...h.reasons.map((r) => `• ${r}`)] : [`${who}:`]
    return [...lines, ...(h.waits ?? []).map((w) => `• ${w}`), ...(h.clashes ?? []).map((c) => `• ${c}`)].join('\n')
  }
  return `This window isn’t showing every saved change: a save that wouldn’t load, conflicts with dev, or loses to another task’s newer save of the same file waits until that’s resolved, and a backend save waits for the next backend restart (saves and merges go in together, a minute after the last one, at most one restart every 10 min). The agents are told (npm run live -- status).\n\n${held.map(one).join('\n\n')}`
}

export const liveHeldLabel = (held: LiveHeld[]): string =>
  held.some((h) => h.reasons.length) ? 'live held' : held.some((h) => h.clashes?.length) ? 'live clash' : `backend at ${/at (\d\d:\d\d)/.exec(held.find((h) => h.waits?.length)?.waits?.[0] ?? '')?.[1] ?? 'next restart'}`
