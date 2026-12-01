import type { SessionItem } from '../../../shared/sessions'

export const SHOWN_ITEMS = 300

export function lastPromptIndex(items: SessionItem[]): number {
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === 'message' && (items[i] as { role: string }).role === 'user') return i
  return -1
}

export const rowKey = (item: SessionItem, fallback: string) => (item.kind === 'tool' && item.id ? `tool:${item.id}` : fallback)
