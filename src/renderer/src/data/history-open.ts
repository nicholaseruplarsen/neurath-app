import { requestFocus, requestOpenChat } from './requests'
import { selectTickets } from './ticket-select'
import { phoneStackOpensEveryChat } from './jarvis'
import type { HistoryEntry } from '../../../shared/history'
import type { ShownItem } from '../../../shared/sessions'

type Located = { chat: string; scope: string | null; archived: boolean; index: number | null; total: number }

const SCREEN: Record<string, string> = { venture: '/venture', research: '/experiments', compute: '/compute' }

export const entryChat = (e: HistoryEntry): string | null => e.whereChat ?? (e.who === 'agent' ? (e.chat ?? null) : null)

const ticketIds = (e: HistoryEntry): string[] => [...new Set(`${e.what} ${e.preview ?? ''}`.match(/\bT-\d+\b/g) ?? [])]

const messageOf = (e: HistoryEntry): string | null => (e.kind === 'send' && e.whereChat && e.preview && (e.method === 'agent.send' || e.method === 'reactions.toggle') ? e.preview.replace(/…$/, '') : null)

export function entryTarget(e: HistoryEntry): string | null {
  const chat = entryChat(e)
  if (!chat) return null
  if (messageOf(e)) return `Open ${e.where ?? 'the chat'} at this message`
  if (e.kind === 'ticket' && e.whereChat && ticketIds(e).length) return `Open ${e.where ?? 'the board'} with ${ticketIds(e).join(', ')} picked`
  return `Open ${e.where ?? e.agent ?? 'the chat'}`
}

function openAndGlide(chat: string, scope: string | null, index: number | null, total?: number): void {
  const screen = scope && !phoneStackOpensEveryChat() ? SCREEN[scope] : undefined
  if (screen) {
    if (index !== null) requestFocus(chat, index, total)
    if (!window.location.hash.startsWith(`#${screen}`)) window.location.hash = screen
  } else {
    requestOpenChat(chat, index ?? undefined, total)
    if (!window.location.hash.startsWith('#/harness')) window.location.hash = '/harness'
  }
}

const flat = (s: string) => s.replace(/\s+/g, ' ').trim()

async function shownIndex(at: Located, text: string, sentAt: string): Promise<number | null> {
  const reach = at.index === null ? 400 : Math.max(301, at.total - at.index + 40)
  const view = await window.neurath.call<{ items: (ShownItem & { role?: string; text?: string })[] }>('agent.view', reach, at.chat).catch(() => null)
  const head = flat(text)
  const sent = Date.parse(sentAt)
  const hits = (view?.items ?? []).filter((i) => i.kind === 'message' && i.role === 'user' && flat(i.text ?? '').includes(head))
  const gap = (i: ShownItem) => (i.time ? Math.abs(Date.parse(i.time) - sent) : Infinity)
  const best = hits.sort((a, b) => Number(!flat(a.text ?? '').startsWith(head)) - Number(!flat(b.text ?? '').startsWith(head)) || gap(a) - gap(b))[0]
  return best && gap(best) < 10 * 60_000 ? best.index : at.index
}

export async function openEntry(e: HistoryEntry): Promise<void> {
  const chat = entryChat(e)
  if (!chat) throw new Error('It happened in no chat')
  const text = messageOf(e)
  if (text) {
    const at = await window.neurath.call<Located | null>('agent.locateMessage', chat, text, e.at)
    if (!at) throw new Error('Can’t find the chat it went to')
    const index = await shownIndex(at, text, e.at)
    openAndGlide(at.chat, at.archived ? null : at.scope, index, at.total)
    if (index === null) throw new Error('Opened the chat, but the message isn’t in it any more (rewound or compacted away)')
    return
  }
  openAndGlide(chat, null, null)
  const ids = e.kind === 'ticket' && e.whereChat ? ticketIds(e) : []
  if (ids.length) selectTickets(e.whereChat!, ids, ids[ids.length - 1])
}
