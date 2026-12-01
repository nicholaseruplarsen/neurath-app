import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Task, TaskState } from '../shared/coordinator'
import { AGENTLESS_TODO_ONLY, TICKET_COLUMNS, type Ticket, type TicketColumn, type TicketView } from '../shared/tickets'
import { ChatRegistry } from './chats'
import { repositoryFromRemote } from './github'
import { readJsonCached, statKey } from './json-cache'

const file = (dir: string) => join(dir, 'tickets.json')
export const tasksFile = (dir: string) => join(dir, 'tasks.json')

const BACKFILL_MS = 3 * 24 * 3600_000
export const MAX_BULK = 500

const FOR_STATE: Record<TaskState, TicketColumn> = {
  running: 'doing',
  needs_you: 'needs_you',
  failed: 'needs_you',
  waiting: 'done',
  paused: 'doing',
  closed: 'done'
}

export const readTicketsRaw = (dir: string): Ticket[] => read(dir)
export const writeTicketsRaw = (dir: string, tickets: Ticket[]): void => write(dir, tickets)
export const syncTickets = (dir: string): Ticket[] => sync(dir)

function read(dir: string): Ticket[] {
  try {
    return (JSON.parse(readFileSync(file(dir), 'utf8')) as { tickets: Ticket[] }).tickets ?? []
  } catch {
    return []
  }
}

function write(dir: string, tickets: Ticket[]): void {
  const tmp = `${file(dir)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ tickets }, null, 2))
  renameSync(tmp, file(dir))
}

const parseTasks = (text: string): Task[] => (JSON.parse(text) as { tasks: Task[] }).tasks ?? []

export function readTasks(dir: string): Task[] {
  try {
    return readJsonCached(tasksFile(dir), parseTasks, []).slice()
  } catch {
    return []
  }
}

export function readTasksFresh(dir: string): Task[] {
  try {
    return parseTasks(readFileSync(tasksFile(dir), 'utf8'))
  } catch {
    return []
  }
}

function findPr(text: string | null): Ticket['pr'] {
  if (!text) return null
  let pr: Ticket['pr'] = null
  for (const m of text.matchAll(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)|\(#(\d+)\)|\b(?:PR|pull request) #(\d+)/gi)) {
    pr = { number: Number(m[1] ?? m[2] ?? m[3]), url: m[1] ? m[0] : null }
  }
  return pr
}

const FIRST = process.env.HARNESS_AWAY === '1' ? 5000 : 0
const nextId = (tickets: Ticket[]) => `T-${tickets.reduce((n, t) => Math.max(n, Number(t.id.slice(2)) || 0), FIRST) + 1}`

const elsewhere = (dir: string) => new Set(new ChatRegistry(dir).read().flatMap((c) => (c.home ? [c.id] : [])))

export const ticketsOf = (dir: string, pick: (t: Ticket) => boolean): Ticket[] => read(dir).filter(pick)

export function takeTickets(dir: string, pick: (t: Ticket) => boolean): Ticket[] {
  const tickets = read(dir)
  const taken = tickets.filter(pick)
  if (!taken.length) return []
  appendFileSync(join(dir, 'tickets-moved.jsonl'), taken.map((t) => JSON.stringify({ ...t, movedAt: new Date().toISOString() })).join('\n') + '\n')
  write(dir, tickets.filter((t) => !pick(t)))
  return taken
}

export function seedTickets(dir: string, incoming: Ticket[]): string[] {
  const tickets = read(dir)
  const here: string[] = []
  for (const t of incoming) {
    if (!t?.id || !t.coordinator) continue
    here.push(t.id)
    if (tickets.some((x) => x.id === t.id || (t.chat && !t.hidden && x.chat === t.chat && x.coordinator === t.coordinator && !x.hidden))) continue
    tickets.push(t)
  }
  if (here.length) write(dir, tickets)
  return here
}

function sync(dir: string): Ticket[] {
  const tickets = read(dir)
  let changed = false
  const now = Date.now()
  const away = elsewhere(dir)
  const byChat = new Map<string, Ticket>()
  for (const x of tickets) {
    if (!x.chat && !x.assignee && x.column !== 'todo') {
      x.column = 'todo'
      changed = true
    }
    if (!x.chat) continue
    const had = byChat.get(x.chat)
    if (!had || (had.hidden && !x.hidden)) byChat.set(x.chat, x)
  }
  for (const task of readTasks(dir)) {
    if (away.has(task.coordinator)) continue
    let t = byChat.get(task.id)
    if (!t) {
      if (task.state === 'closed' && now - Date.parse(task.updatedAt) > BACKFILL_MS) continue
      t = { id: nextId(tickets), coordinator: task.coordinator, title: task.title, note: null, column: FOR_STATE[task.state], chat: task.id, pr: null, by: 'coordinator', createdAt: task.createdAt, updatedAt: task.updatedAt }
      tickets.push(t)
      byChat.set(task.id, t)
      changed = true
    }
    if (t.synced === task.updatedAt) continue
    t.synced = task.updatedAt
    if (!t.assignee) t.column = FOR_STATE[task.state]
    const pr = findPr(task.last)
    if (pr && (pr.number !== t.pr?.number || (pr.url && !t.pr.url))) t.pr = pr
    t.updatedAt = task.updatedAt > t.updatedAt ? task.updatedAt : t.updatedAt
    changed = true
  }
  if (changed) write(dir, tickets)
  return tickets
}

const inputs = (dir: string) => [file(dir), tasksFile(dir), join(dir, 'chats.json')].map(statKey).join('|')
const synced = new Map<string, { key: string; tickets: readonly Ticket[] }>()

export const cachedTickets = (dir: string): readonly Ticket[] => syncedTickets(dir)

function syncedTickets(dir: string): readonly Ticket[] {
  const hit = synced.get(dir)
  if (hit && hit.key === inputs(dir)) return hit.tickets
  const tickets = sync(dir)
  synced.set(dir, { key: inputs(dir), tickets })
  return tickets
}

const repos = new Map<string, string | null>()
const repoOf = (cwd: string) => {
  if (!repos.has(cwd)) repos.set(cwd, existsSync(cwd) ? repositoryFromRemote(cwd) : null)
  return repos.get(cwd)!
}

export function listTickets(dir: string, coordinator: string): TicketView[] {
  const tasks = new Map(readTasks(dir).map((t) => [t.id, t]))
  const chats = new Map(new ChatRegistry(dir).read().map((c) => [c.id, c]))
  const home = chats.get(coordinator)?.cwd ?? null
  return syncedTickets(dir)
    .filter((t) => t.coordinator === coordinator && !t.hidden)
    .map((t) => {
      const task = t.chat ? tasks.get(t.chat) : undefined
      const chat = t.chat ? chats.get(t.chat) : undefined
      const cwd = task?.cwd ?? chat?.cwd ?? home
      const repo = t.pr && !t.pr.url && cwd ? repoOf(cwd) : null
      return {
        ...t,
        pr: t.pr && { number: t.pr.number, url: t.pr.url ?? (repo ? `https://github.com/${repo}/pull/${t.pr.number}` : null) },
        chatTitle: task?.title ?? chat?.title ?? null,
        cwd,
        state: task?.state ?? null
      }
    })
}

function find(tickets: readonly Ticket[], coordinator: string, ref: string): Ticket {
  const r = ref.trim()
  const mine = tickets.filter((t) => t.coordinator === coordinator && !t.hidden)
  const t = mine.find((x) => x.id.toLowerCase() === r.toLowerCase() || x.id === `T-${r}`) ?? (r.length >= 8 ? mine.find((x) => x.chat?.startsWith(r)) : undefined)
  if (!t) {
    const elsewhere = tickets.some((x) => !x.hidden && x.id.toLowerCase() === r.toLowerCase())
    throw new Error(`No ticket ${ref} on this board${elsewhere ? ' (it is on another coordinator’s board)' : ''}`)
  }
  return t
}

export function checkTicket(dir: string, coordinator: string, ref: string): void {
  find(syncedTickets(dir), coordinator, ref)
}

function column(c: unknown): TicketColumn {
  if (TICKET_COLUMNS.includes(c as TicketColumn)) return c as TicketColumn
  throw new Error(`The column is one of ${TICKET_COLUMNS.join(', ')}`)
}

function prFrom(v: unknown): Ticket['pr'] {
  if (v == null || v === '') return null
  const s = String(v).trim()
  const url = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)/.exec(s)
  if (url) return { number: Number(url[1]), url: url[0] }
  const n = /^#?(\d+)$/.exec(s)
  if (n) return { number: Number(n[1]), url: null }
  throw new Error('pr is a pull request number or its GitHub link')
}

export interface TicketInput {
  title?: string
  note?: string | null
  column?: string
  chat?: string | null
  pr?: string | number | null
}

export function createTicket(dir: string, coordinator: string, by: Ticket['by'], a: TicketInput): Ticket {
  return createTickets(dir, coordinator, by, [a])[0]
}

export function createTickets(dir: string, coordinator: string, by: Ticket['by'], list: TicketInput[]): Ticket[] {
  if (!Array.isArray(list) || !list.length) throw new Error('Give at least one ticket')
  if (list.length > MAX_BULK) throw new Error(`At most ${MAX_BULK} tickets at once`)
  const tickets = sync(dir)
  const tasks = readTasks(dir)
  const added: Ticket[] = []
  const out: Ticket[] = []
  list.forEach((a, i) => {
    const at = list.length > 1 ? ` (ticket ${i + 1}, “${String(a?.title ?? '').slice(0, 40)}”)` : ''
    try {
      const title = String(a?.title ?? '').trim().slice(0, 160)
      if (!title) throw new Error('A ticket needs a title')
      const chat = a.chat ? chatOf(dir, coordinator, a.chat) : null
      const note = a.note?.trim() || null
      if (by !== 'you') {
        const same = tickets.find((x) => x.coordinator === coordinator && !x.hidden && x.by === by && x.title === title && x.note === note && x.chat === chat && Date.now() - Date.parse(x.createdAt) < 2 * 60_000)
        if (same) return void out.push(same)
      }
      const now = new Date().toISOString()
      const t: Ticket = { id: nextId(tickets), coordinator, title, note, column: a.column ? column(a.column) : 'todo', chat, pr: prFrom(a.pr), by, createdAt: now, updatedAt: now }
      if (!chat && t.column !== 'todo') throw new Error(AGENTLESS_TODO_ONLY)
      if (chat && tasks.some((x) => x.id === chat) && tickets.some((x) => x.chat === chat && !x.hidden)) throw new Error(`That chat has a ticket already: ${tickets.find((x) => x.chat === chat && !x.hidden)!.id}`)
      tickets.push(t)
      added.push(t)
      out.push(t)
    } catch (e) {
      throw new Error(`${(e as Error).message}${at}. Nothing was added.`)
    }
  })
  if (added.length) write(dir, tickets)
  return out
}

function chatOf(dir: string, coordinator: string, ref: string): string {
  const task = readTasks(dir).find((t) => t.coordinator === coordinator && (t.id === ref || (ref.length >= 8 && t.id.startsWith(ref))))
  const chat = task?.id ?? new ChatRegistry(dir).read().find((c) => c.id === ref || (ref.length >= 8 && c.id.startsWith(ref)))?.id ?? null
  if (!chat) throw new Error(`No chat ${ref}`)
  return chat
}

export type TicketPatch = TicketInput & { hidden?: boolean }

function patch(dir: string, coordinator: string, tickets: Ticket[], t: Ticket, a: TicketPatch): void {
  if (a.title !== undefined) {
    const title = String(a.title).trim().slice(0, 160)
    if (!title) throw new Error('A ticket needs a title')
    t.title = title
  }
  if (a.note !== undefined) t.note = a.note?.trim() || null
  if (a.column !== undefined) t.column = column(a.column)
  if (a.pr !== undefined) t.pr = prFrom(a.pr)
  if (a.chat) {
    const chat = chatOf(dir, coordinator, a.chat)
    for (const x of tickets) if (x !== t && x.chat === chat) x.hidden = true
    t.chat = chat
    delete t.synced
  }
  if (!t.chat && !t.assignee && t.column !== 'todo') throw new Error(`${t.id}: ${AGENTLESS_TODO_ONLY}`)
  if (a.hidden) t.hidden = true
  t.updatedAt = new Date().toISOString()
}

export function updateTicket(dir: string, coordinator: string, ref: string, a: TicketPatch): Ticket {
  return updateTickets(dir, coordinator, [{ ...a, id: ref }])[0]
}

export function updateTickets(dir: string, coordinator: string, list: (TicketPatch & { id: string })[]): Ticket[] {
  if (!Array.isArray(list) || !list.length) throw new Error('Give at least one ticket')
  if (list.length > MAX_BULK) throw new Error(`At most ${MAX_BULK} tickets at once`)
  const tickets = sync(dir)
  const out = list.map((a) => {
    const t = find(tickets, coordinator, String(a?.id ?? ''))
    patch(dir, coordinator, tickets, t, a)
    return t
  })
  write(dir, tickets)
  return out
}

export function updateFrom(dir: string, coordinator: string, ref: unknown, a: TicketPatch | undefined): Ticket | Ticket[] {
  if (!Array.isArray(ref)) return updateTicket(dir, coordinator, String(ref ?? ''), a ?? {})
  return updateTickets(dir, coordinator, ref.map((r) => (r && typeof r === 'object' ? { ...(a ?? {}), ...(r as TicketPatch & { id: string }) } : { ...(a ?? {}), id: String(r) })))
}

const removedFile = (dir: string) => join(dir, 'tickets-removed.jsonl')

export function removeTickets(dir: string, coordinator: string, refs: string[]): { removed: string[] } {
  if (!Array.isArray(refs) || !refs.length) throw new Error('Give at least one ticket')
  const tickets = sync(dir)
  const picked = new Set(refs.map((r) => find(tickets, coordinator, String(r))))
  const tasks = new Set(readTasks(dir).map((x) => x.id))
  const now = new Date().toISOString()
  const gone = [...picked].filter((t) => !(t.chat && tasks.has(t.chat)))
  if (gone.length) appendFileSync(removedFile(dir), gone.map((t) => JSON.stringify({ ...t, removedAt: now })).join('\n') + '\n')
  write(dir, tickets.flatMap((x) => (!picked.has(x) ? [x] : x.chat && tasks.has(x.chat) ? [{ ...x, hidden: true, updatedAt: now }] : [])))
  return { removed: [...picked].map((t) => t.id) }
}

export function removeFrom(dir: string, coordinator: string, ref: unknown): { removed: string[] } {
  return removeTickets(dir, coordinator, Array.isArray(ref) ? ref.map(String) : [String(ref ?? '')])
}

export function restoreTickets(dir: string, coordinator: string, ids: unknown): { restored: string[] } {
  const want = new Set((Array.isArray(ids) ? ids : [ids]).map(String))
  const tickets = sync(dir)
  const back = new Map<string, Ticket>()
  if (existsSync(removedFile(dir)))
    for (const line of readFileSync(removedFile(dir), 'utf8').split('\n')) {
      try {
        const { removedAt: _, ...t } = JSON.parse(line) as Ticket & { removedAt?: string }
        if (t.coordinator === coordinator && want.has(t.id)) back.set(t.id, t)
      } catch {
        continue
      }
    }
  const restored: string[] = []
  const now = new Date().toISOString()
  for (const id of want) {
    const here = tickets.find((x) => x.coordinator === coordinator && x.id === id)
    if (here?.hidden) {
      delete here.hidden
      here.updatedAt = now
      restored.push(id)
      continue
    }
    const t = back.get(id)
    if (!t || (here && here.createdAt === t.createdAt)) continue
    if (t.chat && tickets.some((x) => x.chat === t.chat && !x.hidden)) continue
    const fresh = { ...t, id: tickets.some((x) => x.id === t.id) ? nextId(tickets) : t.id, updatedAt: now }
    tickets.push(fresh)
    restored.push(fresh.id)
  }
  if (restored.length) write(dir, tickets)
  return { restored }
}

const TICKET_FIELDS = {
  title: { type: 'string', description: 'A few words' },
  note: { type: 'string', description: 'Optional detail, one or two lines' },
  column: { type: 'string', enum: TICKET_COLUMNS, description: 'Defaults to todo. Without a chat it must be todo: only a ticket with a chat Owner can open goes in doing, needs_you or done' },
  chat: { type: 'string', description: 'The task (id or first 8 characters) working on it, if any' },
  pr: { type: 'string', description: 'Its pull request: number or GitHub link' }
}

export const TICKET_TOOLS = [
  {
    name: 'create_ticket',
    description: `Add tickets to the board over the coordinator’s chat: work to do, found, or split off. One ticket with title (and note, column…), or several in one call with tickets (up to ${MAX_BULK}; all are added or, on an error, none). A task you start is a ticket already; don’t add one for it.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...TICKET_FIELDS,
        tickets: { type: 'array', description: 'Several tickets at once, instead of title', items: { type: 'object', properties: TICKET_FIELDS, required: ['title'] } }
      }
    }
  },
  {
    name: 'update_ticket',
    description: 'Change a ticket’s title, note or pull request.',
    inputSchema: { type: 'object', properties: { ticket: { type: 'string', description: 'T-3, or the task id working on it' }, title: { type: 'string' }, note: { type: 'string' }, pr: { type: 'string', description: 'Pull request number or GitHub link' } }, required: ['ticket'] }
  },
  {
    name: 'move_ticket',
    description: 'Move tickets to another column: one with ticket, or several in one call with tickets (all move, or on an error none). A task’s ticket also moves itself when the task’s state changes. A ticket with no chat stays in todo: to move it on, start a task on it (start_task with ticket), or remove it once it isn’t needed.',
    inputSchema: { type: 'object', properties: { ticket: { type: 'string' }, tickets: { type: 'array', items: { type: 'string' }, description: 'Several tickets (T-3, …), instead of ticket' }, column: { type: 'string', enum: TICKET_COLUMNS } }, required: ['column'] }
  },
  {
    name: 'remove_tickets',
    description: 'Remove tickets from your own board in one call: ones no longer needed, or a cleared Done column. A ticket whose task still exists is hidden (its task stays as it is; close_task closes it). Owner can undo it from History.',
    inputSchema: { type: 'object', properties: { tickets: { type: 'array', items: { type: 'string' }, description: 'T-3, … (or the task ids working on them)' }, column: { type: 'string', enum: TICKET_COLUMNS, description: 'Instead of tickets: every ticket in this column, e.g. done' } } }
  },
  {
    name: 'list_tickets',
    description: 'List the board’s tickets, by column.',
    inputSchema: { type: 'object', properties: { include_done: { type: 'boolean' } } }
  }
]

export const COORDINATOR_ONLY_TICKET_TOOLS = new Set(['remove_tickets'])

export function callTicketTool(dir: string, coordinator: string, by: Ticket['by'], self: string | null, name: string, a: Record<string, any>): unknown {
  const brief = (t: Ticket) => ({ id: t.id, title: t.title, column: t.column, ...(t.note ? { note: t.note } : {}), ...(t.chat ? { chat: t.chat.slice(0, 8) } : {}), ...(t.pr ? { pr: t.pr.url ?? `#${t.pr.number}` } : {}) })
  const str = (v: unknown) => (v == null ? undefined : String(v))
  const input = (x: Record<string, any>): TicketInput => ({ title: str(x?.title), note: str(x?.note), column: str(x?.column), chat: str(x?.chat), pr: x?.pr })
  const refs = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v.trim() ? v.split(/[\s,]+/).filter(Boolean) : [])
  if (name === 'create_ticket') {
    if (Array.isArray(a.tickets) && a.tickets.length) return createTickets(dir, coordinator, by, a.tickets.map(input)).map(brief)
    return brief(createTicket(dir, coordinator, by, input(a)))
  }
  if (name === 'update_ticket') return brief(updateTicket(dir, coordinator, String(a.ticket ?? self ?? ''), { title: str(a.title), note: str(a.note), pr: a.pr }))
  if (name === 'move_ticket') {
    const many = refs(a.tickets)
    if (many.length) return updateTickets(dir, coordinator, many.map((id) => ({ id, column: str(a.column) }))).map(brief)
    return brief(updateTicket(dir, coordinator, String(a.ticket ?? ''), { column: str(a.column) }))
  }
  if (name === 'remove_tickets') {
    if (by !== 'coordinator') throw new Error('Only the board’s coordinator removes tickets; tell it which to remove')
    const many = refs(a.tickets)
    const ids = many.length ? many : a.column ? listTickets(dir, coordinator).filter((t) => t.column === column(a.column)).map((t) => t.id) : []
    if (!ids.length) return { removed: [], note: a.column ? `No tickets in ${String(a.column)}` : 'Give tickets or column' }
    return { ...removeTickets(dir, coordinator, ids), note: 'Owner can undo it from History' }
  }
  if (name === 'list_tickets') return listTickets(dir, coordinator).filter((t) => a.include_done || t.column !== 'done').map(brief)
  return undefined
}
