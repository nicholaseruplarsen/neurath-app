import type { SessionItem, SessionTranscript } from '../../shared/sessions'

export const COLD_CHATS = 32

export function markCold(t: SessionTranscript): SessionTranscript {
  return { ...t, items: t.items.map((i) => (i.index >= 0 ? { ...i, cold: true as const } : i)) }
}

export class ColdTails {
  private tails = new Map<string, SessionItem[]>()
  private max: number
  constructor(max = COLD_CHATS) {
    this.max = max
  }

  keep(chat: string, raw: SessionItem[]): void {
    this.tails.delete(chat)
    this.tails.set(chat, raw)
    while (this.tails.size > this.max) this.tails.delete(this.tails.keys().next().value as string)
  }

  item(chat: string, index: number): SessionItem | null {
    return this.tails.get(chat)?.[index] ?? null
  }
}
