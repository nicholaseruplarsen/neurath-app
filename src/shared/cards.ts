import type { SessionSummary } from './sessions'

export const LIVE_MS = 60 * 60_000

export function onNeurath(cwd: string | null): boolean {
  return !!cwd && /\/(neurath|harness|claude-harness)(-tasks(?:\.noindex)?\/[^/]+)?(\/|$)|\/\.neurath\/tasks\.noindex\/[^/]+(\/|$)/.test(cwd)
}

export function hasCard(s: SessionSummary, now: number): boolean {
  return s.provider === 'claude-code' && !s.archived && now - Date.parse(s.updatedAt) < LIVE_MS && (onNeurath(s.cwd) || !!s.box)
}

export type ClosedCards = Record<string, { at: string; settling: boolean }>

const QUIET_MS = 3 * 60_000

export function isClosed(closed: ClosedCards, s: Pick<SessionSummary, 'id' | 'updatedAt'>): boolean {
  const c = closed[s.id]
  return !!c && (c.settling || s.updatedAt <= c.at)
}

export function settleClosed(closed: ClosedCards, sessions: Pick<SessionSummary, 'id' | 'updatedAt'>[], now: number): ClosedCards {
  const byId = new Map(sessions.map((s) => [s.id, s]))
  let changed = false
  const next: ClosedCards = {}
  for (const [id, c] of Object.entries(closed)) {
    const s = byId.get(id)
    const last = s && s.updatedAt > c.at ? s.updatedAt : c.at
    if (now - Date.parse(last) > LIVE_MS) {
      changed = true
      continue
    }
    if (!c.settling) {
      next[id] = c
      continue
    }
    const settled = { at: last, settling: now - Date.parse(last) < QUIET_MS }
    changed ||= settled.at !== c.at || settled.settling !== c.settling
    next[id] = settled
  }
  return changed ? next : closed
}

export type CardState = 'working' | 'needs_you' | 'idle' | 'finished'

export interface CardInfo {
  id: string
  title: string
  cwd: string | null
  box?: string
  updatedAt: string
  idleMin: number
  state: CardState
  process: boolean
  cpu: number
  owner: 'neurath' | 'outside'
  task: { id: string; state: string; coordinator: string } | null
}
