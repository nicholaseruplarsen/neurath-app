export const CHATS_POLL_MS = 3000
export const CHATS_IDLE_POLL_MS = 10_000
export const CHATS_IDLE_AFTER_MS = 60_000

export function chatsPaceMs(idleMs: number, focused: boolean): number {
  return focused && idleMs < CHATS_IDLE_AFTER_MS ? CHATS_POLL_MS : CHATS_IDLE_POLL_MS
}

export function sharedEveryMs(asks: Iterable<number>): number | null {
  let min: number | null = null
  for (const ms of asks) if (Number.isFinite(ms) && ms > 0 && (min === null || ms < min)) min = ms
  return min
}
