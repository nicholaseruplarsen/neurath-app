import { useRef } from 'react'
import type { ShownItem } from '../../../shared/sessions'

export interface Pending {
  text: string
  label: string
}

export function useLandedRows(rows: { key: string; item: ShownItem }[] | null, pending: Pending[], chat: string | null): Map<string, string> {
  const seen = useRef<Set<string> | null>(null)
  const landed = useRef(new Map<string, string>())
  const before = useRef<Pending[]>([])
  const seenChat = useRef(chat)
  if (seenChat.current !== chat) {
    seenChat.current = chat
    seen.current = null
    landed.current = new Map()
    before.current = []
  }
  if (!rows) return landed.current
  if (!seen.current) seen.current = new Set(rows.map((r) => r.key))
  for (const r of rows) {
    if (seen.current.has(r.key)) continue
    seen.current.add(r.key)
    if (r.item.kind !== 'message' || r.item.role !== 'user') continue
    const text = r.item.text.trim()
    const was = before.current.find((p) => p.text.trim() === text)
    if (was) landed.current.set(r.key, was.label)
  }
  before.current = pending
  return landed.current
}
