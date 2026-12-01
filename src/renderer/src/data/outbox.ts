import { useRef } from 'react'
import { backendPoll, usePolled } from './polled'

export interface OutboxItem {
  nonce: string
  text: string
  at: string
  state: 'sending' | 'resending' | 'held' | 'sent'
  why: string
}

const KEEP_SENT_MS = 60_000
const none = async (): Promise<OutboxItem[]> => []

export function useOutbox(chat: string | null): OutboxItem[] {
  const real = !!chat && chat !== 'new'
  const { value } = usePolled<OutboxItem[]>(real ? `agent.outbox:${chat}` : 'agent.outbox:none', real ? backendPoll<OutboxItem[]>('agent.outbox', chat) : none, (v) => (v?.length ? 1500 : 3000))
  const left = useRef(new Map<string, { item: OutboxItem; chat: string | null; at: number }>())
  const seen = useRef({ chat, items: new Map<string, OutboxItem>() })
  const now = Date.now()
  const current = real ? (value ?? []) : []
  const ids = new Set(current.map((x) => x.nonce))
  if (seen.current.chat === chat) for (const [nonce, item] of seen.current.items) if (!ids.has(nonce)) left.current.set(nonce, { item: { ...item, state: 'sent' }, chat, at: now })
  seen.current = { chat, items: new Map(current.map((x) => [x.nonce, x])) }
  for (const [nonce, l] of left.current) if (ids.has(nonce) || now - l.at > KEEP_SENT_MS) left.current.delete(nonce)
  return [...current, ...[...left.current.values()].filter((l) => l.chat === chat).map((l) => l.item)]
}

const LABELS: Record<OutboxItem['state'], string> = { sending: 'Sent', sent: 'Sent', resending: 'Sent · resending after a restart', held: 'Held: waiting for its machine' }
export const outboxLabel = (item: OutboxItem): string => LABELS[item.state]
