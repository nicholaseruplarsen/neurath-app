export const IDLE_POLL_AFTER_MS = 60_000
export const IDLE_OPEN_EVERY_MS = 60_000
export const IDLE_CHANGED_EVERY_MS = 3 * 60_000
export const IDLE_UNSEEN_EVERY_MS = 30 * 60_000

export interface IdlePollAsk {
  hidden: boolean
  idleMs: number
  open: boolean
  stamp: string | undefined
  lastStamp: string | undefined
  sinceRunMs: number
}

export function idlePollDue(a: IdlePollAsk): boolean {
  if (a.hidden) return false
  if (a.idleMs < IDLE_POLL_AFTER_MS) return true
  const changed = a.stamp !== undefined && a.stamp !== a.lastStamp
  if (a.open) return changed || a.sinceRunMs >= IDLE_OPEN_EVERY_MS
  return a.sinceRunMs >= (changed ? IDLE_CHANGED_EVERY_MS : IDLE_UNSEEN_EVERY_MS)
}

const CHAT_KEY = /^(?:graph|chat-status):[^:]+:(.+)$/
export function polledChatOf(key: string): string | null {
  return CHAT_KEY.exec(key)?.[1] ?? null
}

export function chatStamps(chats: readonly { id: string }[] | null | undefined): Map<string, string> {
  const m = new Map<string, string>()
  for (const c of chats ?? []) m.set(c.id, JSON.stringify(c))
  return m
}
