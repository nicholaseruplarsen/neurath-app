export interface WarmCandidate {
  id: string
  createdAt: string
  lastOpenedAt?: string
  archived?: boolean
  provider?: string
  box?: string | null
  home?: string | null
}

export const WARM_LIVE = 80
export const WARM_ARCHIVED = 120
export const WARM_ARCHIVED_DAYS = 14

const seen = (c: WarmCandidate) => c.lastOpenedAt ?? c.createdAt

export function chatsToWarm<T extends WarmCandidate>(chats: T[], now: number, kept: (c: T) => boolean): T[] {
  const usable = chats.filter((c) => c.provider !== 'codex' && !c.box).sort((a, b) => seen(b).localeCompare(seen(a)))
  const since = now - WARM_ARCHIVED_DAYS * 86_400_000
  const live = usable.filter((c) => !c.archived).slice(0, WARM_LIVE)
  const archivedRecently = usable.filter((c) => c.archived && Date.parse(seen(c)) >= since).slice(0, WARM_ARCHIVED)
  return [...live, ...archivedRecently].filter((c) => !kept(c))
}
