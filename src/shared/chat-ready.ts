export type ReadyWhy = 'asked' | 'done' | 'failed'

export interface ChatReady {
  at: string
  why: ReadyWhy
}

export const READY_COOLDOWN_MS = 3 * 60_000
export const READY_BATCH_MS = 10_000

export const READY_RULE =
  'Only when a chat needs you: it asked you something, or a message you typed finished or failed. Never for task chats, turns an agent started without asking you anything, the chat on screen, or while the window is focused. At most one per chat every 3 minutes; chats that finish together share one banner.'

export function readyWhy(o: { task: boolean; typed: boolean; outcome: 'completed' | 'failed' | 'stopped'; asked: boolean }): ReadyWhy | null {
  if (o.task || o.outcome === 'stopped') return null
  if (o.asked) return 'asked'
  if (!o.typed) return null
  return o.outcome === 'failed' ? 'failed' : 'done'
}

export const READY_BODY: Record<ReadyWhy, string> = { asked: 'Asked you something', done: 'Ready for you', failed: 'A message failed' }
