import { useRef } from 'react'
import { keepRows } from './row-keep'
import type { Execution } from '@/components/ToolActivity'
import { lastPromptIndex, rowKey } from '@/data/transcript'
import type { LiveReply } from '../../../shared/agent'
import { envelope, messageParts } from '../../../shared/envelope'
import type { ItemPlace, SessionItem, ShownItem } from '../../../shared/sessions'

export interface ChatRow {
  key: string
  memoryKey?: string
  item: SessionItem & Partial<ItemPlace>
  execution: Execution
  live: boolean
}

type UserMessage = Extract<ShownItem, { kind: 'message' }>
type PartItem = { mine: boolean; part: SessionItem & Partial<ItemPlace> }
const partsByItem = new WeakMap<object, PartItem[] | null>()
function partItems(item: UserMessage): PartItem[] | null {
  const hit = partsByItem.get(item)
  if (hit !== undefined) return hit
  const parts = messageParts(item.id, item.text, !!item.clipped)
  const own = parts ? parts.reduce((last, p, n) => (envelope(p) ? last : n), -1) : -1
  const out = parts
    ? parts.map((text, n) => {
        const mine = n === own || (own < 0 && n === parts.length - 1)
        return { mine, part: { ...item, text, ...(mine ? {} : { index: undefined, attachments: undefined, clipped: undefined }) } }
      })
    : null
  partsByItem.set(item, out)
  return out
}

export function chatRows(items: ShownItem[], sessionId: string | null, reply: LiveReply | null, text: boolean, running: boolean): ChatRow[] {
  const lastPrompt = lastPromptIndex(items)
  const rows: ChatRow[] = items.flatMap((item, i) => {
    const memoryKey = rowKey(item, `claude-code:${sessionId}:${item.index}`)
    const execution: Execution = running && i > lastPrompt ? 'running' : 'idle'
    const row = { key: item.kind === 'tool' && item.id ? memoryKey : item.kind === 'event' && item.gap ? `gap:${item.gap.from}` : `i:${item.index}`, memoryKey, item, execution, live: false }
    const parts = item.kind === 'message' && item.role === 'user' ? partItems(item) : null
    if (!parts) return [row]
    return parts.map(({ mine, part }, n) => ({ ...row, key: mine ? row.key : `${row.key}:e${n}`, memoryKey: mine ? memoryKey : `${memoryKey}:e${n}`, item: part }))
  })
  if (!reply) return text ? [...rows, liveText()] : rows
  const known = new Set(items.flatMap((i) => (i.kind === 'tool' && i.id ? [i.id] : [])))
  reply.tools.forEach((tool, j) => {
    if (j === reply.textAfter && text) rows.push(liveText())
    if (tool.id && known.has(tool.id)) return
    const memoryKey = rowKey(tool, `live:${j}`)
    rows.push({ key: memoryKey, memoryKey, item: tool, execution: running ? 'running' : 'idle', live: true })
  })
  if (text && reply.textAfter >= reply.tools.length) rows.push(liveText())
  return rows
}

const liveText = (): ChatRow => ({ key: 'live-text', item: { kind: 'message', role: 'assistant', time: null, text: '' }, execution: 'running', live: true })

export function useFreshRows(rows: ChatRow[] | null, chat: string | null, liveNow: () => string | null): Set<string> {
  const seen = useRef<Set<string> | null>(null)
  const fresh = useRef(new Set<string>())
  const lastLive = useRef<string | null>(null)
  const seenChat = useRef(chat)
  if (seenChat.current !== chat) {
    seenChat.current = chat
    seen.current = null
    fresh.current = new Set()
    lastLive.current = null
  }
  if (!rows) return fresh.current
  if (!seen.current) seen.current = new Set(rows.map((r) => r.key))
  lastLive.current = liveNow() ?? lastLive.current
  for (const r of rows) {
    if (seen.current.has(r.key)) continue
    seen.current.add(r.key)
    const takesOver = r.item.kind === 'message' && lastLive.current !== null && r.item.text.trim() === lastLive.current.trim()
    if (!takesOver) fresh.current.add(r.key)
  }
  if (!rows.some((r) => r.key === 'live-text')) seen.current.delete('live-text')
  return fresh.current
}

export function useKeptRows(chat: string | null, rows: ChatRow[]): ChatRow[] {
  const kept = useRef<{ chat: string | null; rows: ChatRow[] } | null>(null)
  const out = keepRows(kept.current?.chat === chat ? kept.current.rows : null, rows)
  kept.current = { chat, rows: out }
  return out
}
