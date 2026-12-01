import { useSyncExternalStore } from 'react'
import type { AgentName, InboxRow, InboxView } from '../../../shared/inbox'
import { everyVisible } from './visible'
import { openAgent } from './home'
import { loadPersistent, updatePersistent } from './persist'
import { backendPoll, polledAnswer } from './polled'
import { keepById } from './row-keep'

export type { AgentName, InboxRow, InboxView } from '../../../shared/inbox'

const EVERY_MS = 4000
let value: InboxView | null = null
let json = ''
const loadInbox = backendPoll<InboxView | null>('inbox.view')
let timer: (() => void) | null = null
const listeners = new Set<() => void>()

const hidden = new Set<string>()
const without = (v: InboxView | null): InboxView | null => {
  if (!v || !hidden.size) return v
  return { ...v, rows: v.rows.filter((r) => !hidden.has(r.id)) }
}
const notify = () => {
  for (const l of listeners) l()
}
let answer: InboxView | null = null

export function hideRow(id: string): () => void {
  hidden.add(id)
  value = without(answer)
  notify()
  return () => {
    hidden.delete(id)
    value = without(answer)
    notify()
  }
}

async function load(): Promise<void> {
  try {
    const [next, version] = await polledAnswer('inbox.view', loadInbox)
    if (version === json) return
    json = version
    answer = next && { ...next, rows: keepById(answer?.rows, next.rows) }
    value = without(next)
    notify()
  } catch {
  }
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  if (!timer) {
    void load()
    timer = everyVisible(() => void load(), EVERY_MS)
  }
  return () => {
    listeners.delete(l)
    if (!listeners.size && timer) {
      timer()
      timer = null
    }
  }
}

export function useInbox(): InboxView | null {
  return useSyncExternalStore(subscribe, () => value)
}

export const reloadInbox = load

export const inboxNow = (): InboxView | null => value

const named = new Map<string, AgentName>()
function nameOf(id: string | null | undefined): AgentName | null {
  const now = (id && value?.names[id]) || null
  if (!id || !now) return null
  const was = named.get(id)
  if (was && was.name === now.name && was.hue === now.hue && was.model === now.model) return was
  named.set(id, now)
  return now
}

export const agentNameNow = (id: string): AgentName | null => nameOf(id)

export function useAgentName(id: string | null | undefined): AgentName | null {
  return useSyncExternalStore(subscribe, () => nameOf(id))
}

export async function markRead(chat: string): Promise<void> {
  await window.neurath.call('inbox.read', chat)
  await load()
}

export function searchRows<T extends { name: string; doing: string | null; latest: { text: string } | null }>(rows: T[], q: string): T[] {
  const s = q.trim().toLowerCase()
  if (!s) return rows
  return rows.filter((r) => [r.name, r.doing ?? '', r.latest?.text ?? ''].some((x) => x.toLowerCase().includes(s)))
}

export function holdOrder<T extends { id: string }>(rows: T[], order: string[] | null): T[] {
  if (!order) return rows
  const at = new Map(order.map((id, i) => [id, i]))
  return [...rows].sort((a, b) => (at.get(a.id) ?? order.length) - (at.get(b.id) ?? order.length))
}

export function ago(iso: string, now = Date.now()): string {
  const m = Math.floor((now - Date.parse(iso)) / 60_000)
  if (m < 1) return 'now'
  if (m < 60) return `${m}m`
  if (m < 48 * 60) return `${Math.floor(m / 60)}h`
  return `${Math.floor(m / 1440)}d`
}

export const LIST_MIN = 200
export const LIST_MAX = 520
export const LIST_WIDTH = 264

export const PINS_KEY = 'inbox.pins'
export const GROUPED_KEY = 'inbox.grouped'
export const FOLDED_KEY = 'inbox.folded'
export const GROUP_OF_KEY = 'inbox.groupOf'
export const GROUPS_KEY = 'inbox.groups'
export const GROUP_PINS_KEY = 'inbox.groupPins'
export type ListSide = 'left' | 'right' | 'top' | 'sidebar'
export const LIST_SIDE_KEY = 'jarvis.inbox.side'
export const LIST_SELECTED_KEY = 'jarvis.inbox.selected'

export function unreadTitle(inbox: InboxView): string {
  const from = inbox.rows.filter((r) => r.unread > 0)
  const names = from.slice(0, 3).map((r) => r.name).join(', ') + (from.length > 3 ? ` and ${from.length - 3} more` : '')
  return `${inbox.unread} unread message${inbox.unread === 1 ? '' : 's'} from ${names || 'your agents'}. Click to open ${from[0]?.name ?? 'Jarvis'}`
}

export function openFirstUnread(inbox: InboxView): void {
  const row = inbox.rows.find((r) => r.unread > 0)
  openAgent(row?.id ?? null)
}
export type ListDensity = 'comfortable' | 'compact'
export const DENSITY_KEY = 'inbox.density'
export const SIDEBAR_CHATS_KEY = 'sidebar.chats'
export const SIDEBAR_CHATS_HEIGHT_KEY = 'sidebar.chatsHeight'

export const ARCHIVED_GROUP = 'Archived'
export const ARCHIVED_OPEN_KEY = 'inbox.archivedOpen'

export const groupOfRow = (r: InboxRow, moved: Record<string, string>): string => (r.archived ? ARCHIVED_GROUP : (moved[r.id] ?? r.group ?? 'Other'))

export const foldedWithArchived = (folded: string[], archivedOpen: boolean): string[] => {
  const rest = folded.filter((g) => g !== ARCHIVED_GROUP)
  return archivedOpen ? rest : [...rest, ARCHIVED_GROUP]
}

export function groupNames(rows: InboxRow[], moved: Record<string, string>, made: string[] = []): string[] {
  const rank = (g: string) => (g === ARCHIVED_GROUP ? GROUP_ORDER.length + 1 : GROUP_ORDER.includes(g) ? GROUP_ORDER.indexOf(g) : GROUP_ORDER.length)
  return [...new Set([...rows.filter((r) => r.kind !== 'jarvis').map((r) => groupOfRow(r, moved)), ...made])].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
}

export function addGroup(name: string, existing: string[]): string {
  const g = name.trim()
  if (!g) throw new Error('Give the group a name')
  if (g.length > 40) throw new Error('A group name can be at most 40 characters')
  if (existing.some((x) => x.toLowerCase() === g.toLowerCase())) throw new Error(`There is a group ${g} already`)
  updatePersistent<string[]>(GROUPS_KEY, [], (l) => [...l, g])
  updatePersistent(GROUPED_KEY, false, true)
  return g
}

export function removeGroup(name: string, rows: InboxRow[], moved: Record<string, string>): void {
  const n = rows.filter((r) => r.kind !== 'jarvis' && groupOfRow(r, moved) === name).length
  if (n) throw new Error(`${name} has ${n} agent${n === 1 ? '' : 's'}; move ${n === 1 ? 'it' : 'them'} out first`)
  if (!loadPersistent<string[]>(GROUPS_KEY, []).includes(name)) throw new Error(`${name} isn’t a group made with New group…`)
  updatePersistent<string[]>(GROUPS_KEY, [], (l) => l.filter((x) => x !== name))
}

const GROUP_ORDER = ['Jarvis', 'Harness', 'Venture', 'Compute']

export type ListPart =
  | { kind: 'head'; id: string; label: string; count: number; unread: number; needs: number; folded: boolean | null }
  | { kind: 'row'; row: InboxRow; pinned: boolean; groupPinned: boolean }

export function arrangeRows(rows: InboxRow[], pins: string[], grouped: boolean, folded: string[], searching: boolean, moved: Record<string, string> = {}, groupPins: string[] = [], made: string[] = []): { parts: ListPart[]; shown: InboxRow[] } {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const mine = pins.filter((id) => byId.has(id) && byId.get(id)!.kind !== 'jarvis')
  const pinned = [...rows.filter((r) => r.kind === 'jarvis'), ...mine.map((id) => byId.get(id)!)]
  const rest = rows.filter((r) => !pinned.includes(r))
  const parts: ListPart[] = []
  const head = (id: string, label: string, of: InboxRow[], fold: boolean | null) =>
    parts.push({ kind: 'head', id, label, count: of.length, unread: of.reduce((n, r) => n + r.unread, 0), needs: of.filter((r) => r.state === 'needs_you').length, folded: fold })
  const inGroup = new Set(grouped && !searching ? groupPins : [])
  const row = (r: InboxRow) => parts.push({ kind: 'row', row: r, pinned: pinned.includes(r), groupPinned: inGroup.has(r.id) && !pinned.includes(r) })
  if (searching) {
    ;[...pinned, ...rest].forEach(row)
  } else if (grouped) {
    if (pinned.length) head('pinned', 'Pinned', pinned, null)
    pinned.forEach(row)
    const groups = new Map<string, InboxRow[]>()
    for (const r of rest) groups.set(groupOfRow(r, moved), [...(groups.get(groupOfRow(r, moved)) ?? []), r])
    for (const g of groupNames(rest, moved, made)) {
      const all = groups.get(g) ?? []
      const top = groupPins.filter((id) => all.some((r) => r.id === id)).map((id) => all.find((r) => r.id === id)!)
      const of = [...top, ...all.filter((r) => !top.includes(r))]
      const shut = folded.includes(g)
      head(`group:${g}`, g, of, shut)
      ;(shut ? of.filter((r) => r.state === 'needs_you') : of).forEach(row)
    }
  } else {
    if (mine.length) head('pinned', 'Pinned', pinned, null)
    pinned.forEach(row)
    const live = rest.filter((r) => !r.archived)
    const shelf = rest.filter((r) => r.archived)
    if (mine.length && live.length) head('rest', 'Everyone else', live, null)
    live.forEach(row)
    if (shelf.length) {
      const shut = folded.includes(ARCHIVED_GROUP)
      head(`group:${ARCHIVED_GROUP}`, ARCHIVED_GROUP, shelf, shut)
      if (!shut) shelf.forEach(row)
    }
  }
  return { parts, shown: parts.flatMap((p) => (p.kind === 'row' ? [p.row] : [])) }
}

export function movePin(pins: string[], id: string, over: string): string[] {
  const from = pins.indexOf(id)
  const at = pins.indexOf(over)
  if (from < 0 || at < 0 || from === at) return pins
  const next = pins.filter((p) => p !== id)
  next.splice(next.indexOf(over) + (from < at ? 1 : 0), 0, id)
  return next
}
