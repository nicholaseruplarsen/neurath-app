import { appendFileSync, closeSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  BOARD_ACTIONS,
  LEASE_DEFAULT_MIN,
  LEASE_MAX_MIN,
  checkPostData,
  leaseLive,
  parseDuration,
  type BoardAction,
  type BoardHarness,
  type BoardHolder,
  type BoardPost,
  type BoardSchedule,
  type BoardTask,
  type BoardThreadView,
  type BoardView
} from '../shared/board'
import type { Ticket, TicketView } from '../shared/tickets'
import { enqueue, type AgentConfig } from './agent'
import { ChatRegistry } from './chats'
import { agentMessageText, agentNames, postMessage } from './inbox'
import { SCRIPT } from './message-log'
import { threadOf } from '../shared/board-thread'
import { cachedTickets, createTicket, listTickets, syncTickets, writeTicketsRaw } from './tickets'

export interface BoardCtx {
  dir: string
  repo: string
}

const postsFile = (dir: string) => join(dir, 'board-posts.jsonl')
const schedFile = (dir: string) => join(dir, 'board-schedules.json')
const KEEP_FIRED_MS = 7 * 86_400_000
const MAX_SCHEDULE_MS = 7 * 86_400_000
const MAX_BODY = 4000

export const YOU: BoardHolder = { id: 'you', name: 'Owner', harness: 'you' }
const BOARD: BoardHolder = { id: 'board', name: 'Board', harness: 'cli' }

const postCache = new Map<string, { size: number; posts: BoardPost[] }>()

export function readPosts(dir: string): BoardPost[] {
  const f = postsFile(dir)
  let size: number
  try {
    size = statSync(f).size
  } catch {
    return []
  }
  let c = postCache.get(dir)
  if (!c || size < c.size) c = { size: 0, posts: [] }
  if (size > c.size) {
    const buf = Buffer.alloc(size - c.size)
    const fd = openSync(f, 'r')
    try {
      readSync(fd, buf, 0, buf.length, c.size)
    } finally {
      closeSync(fd)
    }
    const end = buf.lastIndexOf(10)
    if (end >= 0) {
      for (const line of buf.subarray(0, end).toString('utf8').split('\n')) {
        if (!line.trim()) continue
        try {
          c.posts.push(JSON.parse(line) as BoardPost)
        } catch {
          continue
        }
      }
      c.size += end + 1
    }
  }
  postCache.set(dir, c)
  return c.posts
}

function appendPost(dir: string, p: Omit<BoardPost, 'id' | 'at'>): BoardPost {
  const post: BoardPost = { id: randomUUID().slice(0, 12), at: new Date().toISOString(), ...p }
  appendFileSync(postsFile(dir), `${JSON.stringify(post)}\n`)
  return post
}

function readSchedules(dir: string): BoardSchedule[] {
  try {
    return (JSON.parse(readFileSync(schedFile(dir), 'utf8')) as { schedules: BoardSchedule[] }).schedules ?? []
  } catch {
    return []
  }
}

function writeSchedules(dir: string, list: BoardSchedule[]): void {
  const now = Date.now()
  const kept = list.filter((s) => !s.firedAt || now - Date.parse(s.firedAt) < KEEP_FIRED_MS)
  const tmp = `${schedFile(dir)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ schedules: kept }, null, 2))
  renameSync(tmp, schedFile(dir))
}

type Wake = (chat: string, text: string) => void
let wakeFn: Wake | null = null
const pending = new Map<string, string[]>()
let flushTimer: NodeJS.Timeout | null = null
const live = (dir: string) => new Set(new ChatRegistry(dir).read().flatMap((c) => (c.archived ? [] : [c.id])))

function notify(dir: string, targets: Iterable<string>, line: string): void {
  if (!wakeFn) return
  const chats = live(dir)
  for (const id of new Set(targets)) {
    if (!chats.has(id)) continue
    pending.set(id, [...(pending.get(id) ?? []), line])
  }
  if (pending.size && !flushTimer) flushTimer = setTimeout(flush, 2000)
}

function flush(): void {
  flushTimer = null
  const batch = [...pending]
  pending.clear()
  for (const [chat, lines] of batch) {
    try {
      wakeFn?.(chat, lines.join('\n'))
    } catch (e) {
      console.error(`board wake ${chat.slice(0, 8)}: ${(e as Error).message}`)
    }
  }
}

const SIGNED = 'Board (Neurath’s ticket board: claims, posts and follow-ups)'

export function startBoard(config: AgentConfig): () => void {
  const ctx = { dir: config.dir, repo: config.cwd }
  wakeFn = (chat, text) => {
    const body = `${text}\n\nRead a thread with the board tool (action "thread"), reply with action "post".`
    postMessage(config.dir, { from: `${SCRIPT}board`, to: chat, kind: 'message', text: body })
    enqueue(config, chat, agentMessageText('Board', SIGNED, 'board', null, body), [], undefined, undefined, { hold: 'debounce' })
  }
  const tick = () => {
    try {
      boardTick(ctx)
    } catch (e) {
      console.error(`board tick: ${(e as Error).message}`)
    }
  }
  const t = setInterval(tick, 15_000)
  t.unref()
  setTimeout(tick, 5000).unref()
  return () => clearInterval(t)
}

export function holderOf(ctx: BoardCtx, raw: unknown): BoardHolder {
  if (raw == null || raw === 'you') return YOU
  const r = (typeof raw === 'string' ? { id: raw } : raw) as Partial<BoardHolder>
  const id = String(r.id ?? '').trim().slice(0, 80)
  if (!id || id === 'you') return YOU
  const chat = new ChatRegistry(ctx.dir).get(id)
  if (chat) {
    const name = agentNames(ctx.dir, ctx.repo)[id]?.name ?? chat.title ?? null
    const p = String(chat.provider ?? '')
    return { id, name, harness: p === 'codex' ? 'codex' : p.includes('gemini') ? 'gemini' : 'claude' }
  }
  const harness: BoardHarness = (['claude', 'codex', 'gemini', 'cli'] as const).includes(r.harness as 'cli') ? (r.harness as BoardHarness) : 'cli'
  return { id, name: r.name ? String(r.name).slice(0, 60) : null, harness }
}

const who = (h: BoardHolder) => h.name ?? h.id.slice(0, 12)
const quote = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const hhmm = (iso: string) => iso.slice(11, 16)

function mine(tickets: readonly Ticket[], coordinator: string): Ticket[] {
  return tickets.filter((t) => t.coordinator === coordinator && !t.hidden)
}

function findIn(list: Ticket[], ref: unknown): Ticket {
  const r = String(ref ?? '').trim()
  if (!r) throw new Error('Name the ticket (T-3)')
  const t = list.find((x) => x.id.toLowerCase() === r.toLowerCase() || x.id === `T-${r}`) ?? (r.length >= 8 ? list.find((x) => x.chat?.startsWith(r)) : undefined)
  if (!t) throw new Error(`No ticket ${r} on this board`)
  return t
}

function openBlockers(t: Ticket, byId: Map<string, Ticket>): string[] {
  return (t.blockedBy ?? []).filter((b) => {
    const x = byId.get(b)
    return !!x && x.column !== 'done'
  })
}

const isReady = (t: Ticket, byId: Map<string, Ticket>, now = Date.now()) => t.column === 'todo' && !leaseLive(t.lease, now) && !openBlockers(t, byId).length

const audience = (t: Ticket, except: string) => [...(t.watchers ?? []), t.assignee?.id, t.creator, t.chat].filter((x): x is string => !!x && x !== except)

function expireLeases(ctx: BoardCtx, tickets: Ticket[], now = Date.now()): boolean {
  let changed = false
  for (const t of tickets) {
    if (!t.lease || leaseLive(t.lease, now) || t.hidden) continue
    const h = t.lease.holder
    t.lease = null
    if (t.column === 'doing' && !t.chat) {
      t.column = 'todo'
      t.assignee = null
    } else if (t.column === 'doing') t.assignee = null
    t.updatedAt = new Date(now).toISOString()
    changed = true
    appendPost(ctx.dir, { channel: t.coordinator, thread: t.id, from: BOARD, kind: 'system', body: `${who(h)}’s lease ran out; it is free to claim again` })
    notify(ctx.dir, [...audience(t, ''), h.id], `${t.id} “${quote(t.title, 60)}”: ${who(h)}’s lease ran out, so it went back to To do.`)
  }
  return changed
}

function load(ctx: BoardCtx, now = Date.now()): Ticket[] {
  const tickets = syncTickets(ctx.dir)
  if (expireLeases(ctx, tickets, now)) writeTicketsRaw(ctx.dir, tickets)
  return tickets
}

const leaseDue = (list: readonly Ticket[], now = Date.now()) => list.some((t) => !t.hidden && !!t.lease && !leaseLive(t.lease, now))

function peek(ctx: BoardCtx, now = Date.now()): readonly Ticket[] {
  const cached = cachedTickets(ctx.dir)
  return leaseDue(cached, now) ? load(ctx, now) : cached
}

function toTask(t: TicketView, byId: Map<string, Ticket>, posts: BoardPost[], now: number): BoardTask {
  const own = posts.filter((p) => p.thread === t.id && p.channel === t.coordinator)
  const labels = [...(t.labels ?? [])]
  if (t.pr && !labels.some((l) => l.toLowerCase() === 'pr')) labels.unshift('PR')
  return {
    id: t.id,
    title: t.title,
    note: t.note,
    column: t.column,
    chat: t.chat,
    chatTitle: t.chatTitle,
    pr: t.pr,
    labels,
    blockedBy: t.blockedBy ?? [],
    openBlockers: openBlockers(t, byId),
    lease: leaseLive(t.lease, now) ? t.lease! : null,
    assignee: t.assignee ?? null,
    watchers: t.watchers ?? [],
    ready: isReady(t, byId, now),
    posts: own.length,
    lastPost: own[own.length - 1] ?? null,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt
  }
}

const channelName = (ctx: BoardCtx, coordinator: string) => agentNames(ctx.dir, ctx.repo)[coordinator]?.name ?? new ChatRegistry(ctx.dir).get(coordinator)?.title ?? null

const stamp = (f: string) => {
  try {
    const s = statSync(f)
    return `${s.size}:${s.mtimeMs}`
  } catch {
    return '-'
  }
}

const builtViews = new Map<string, { key: string; tickets: readonly Ticket[]; view: BoardView }>()
const VIEW_BUCKET_MS = 15_000

export function boardView(ctx: BoardCtx, coordinator: string): BoardView {
  const tickets = peek(ctx)
  readPosts(ctx.dir)
  const key = [postCache.get(ctx.dir)?.size ?? 0, stamp(schedFile(ctx.dir)), stamp(join(ctx.dir, 'chats.json')), stamp(join(ctx.dir, 'tasks.json')), stamp(join(ctx.dir, 'coordinator.json')), Math.floor(Date.now() / VIEW_BUCKET_MS)].join('|')
  const id = `${ctx.dir}\u0000${coordinator}`
  const hit = builtViews.get(id)
  if (hit && hit.tickets === tickets && hit.key === key) return hit.view
  const view = buildView(ctx, coordinator, tickets)
  builtViews.set(id, { key, tickets: peek(ctx), view })
  return view
}

function buildView(ctx: BoardCtx, coordinator: string, tickets: readonly Ticket[]): BoardView {
  const byId = new Map(mine(tickets, coordinator).map((t) => [t.id, t]))
  const posts = readPosts(ctx.dir).filter((p) => p.channel === coordinator)
  const now = Date.now()
  return {
    channel: { id: coordinator, name: channelName(ctx, coordinator) },
    now: new Date(now).toISOString(),
    tasks: listTickets(ctx.dir, coordinator).map((t) => toTask(t, byId, posts, now)),
    posts: posts.filter((p) => !p.thread).slice(-100),
    schedules: readSchedules(ctx.dir).filter((s) => s.channel === coordinator && !s.firedAt)
  }
}

const builtThreads = new Map<string, { view: BoardView; posts: number; sched: string; thread: BoardThreadView }>()

export function boardThread(ctx: BoardCtx, coordinator: string, ticket: unknown): BoardThreadView {
  const view = boardView(ctx, coordinator)
  const t = findIn(mine(cachedTickets(ctx.dir), coordinator), ticket)
  const posts = readPosts(ctx.dir)
  const sched = stamp(schedFile(ctx.dir))
  const id = `${ctx.dir}\u0000${coordinator}\u0000${t.id}`
  const hit = builtThreads.get(id)
  if (hit && hit.view === view && hit.posts === posts.length && hit.sched === sched) return hit.thread
  const thread = threadOf(view.tasks, posts, readSchedules(ctx.dir), coordinator, t.id)
  if (builtThreads.size > 200) builtThreads.clear()
  builtThreads.set(id, { view, posts: posts.length, sched, thread })
  return thread
}

const brief = (t: Ticket, byId?: Map<string, Ticket>) => ({
  id: t.id,
  title: t.title,
  column: t.column,
  ...(t.note ? { note: t.note } : {}),
  ...(t.labels?.length ? { labels: t.labels } : {}),
  ...(t.blockedBy?.length ? { blockedBy: t.blockedBy } : {}),
  ...(byId && openBlockers(t, byId).length ? { waitingOn: openBlockers(t, byId) } : {}),
  ...(t.lease ? { lease: { holder: who(t.lease.holder), until: t.lease.until } } : {}),
  ...(t.assignee ? { assignee: who(t.assignee) } : {})
})

function leaseMs(v: unknown): number {
  if (v == null || v === '') return LEASE_DEFAULT_MIN * 60_000
  const ms = parseDuration(v)
  if (!ms) throw new Error('lease is minutes, or like 15m, 1h')
  return Math.min(ms, LEASE_MAX_MIN * 60_000)
}

const canManage = (t: Ticket, h: BoardHolder) => h.id === 'you' || t.lease?.holder.id === h.id || t.assignee?.id === h.id || t.chat === h.id

function addWatcher(t: Ticket, id: string, dir: string) {
  if (!live(dir).has(id)) return
  if (!(t.watchers ?? []).includes(id)) t.watchers = [...(t.watchers ?? []), id]
}

function cleanLabels(v: unknown): string[] {
  const list = Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? v.split(',') : []
  return [...new Set(list.map((l) => String(l).trim().slice(0, 24)).filter(Boolean))].slice(0, 12)
}

function cleanRefs(v: unknown): string[] {
  const list = Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? v.split(/[\s,]+/) : []
  return list.map((x) => String(x).trim()).filter(Boolean)
}

function setBlockers(t: Ticket, refs: string[], list: Ticket[]): void {
  const ids = [...new Set(refs.map((r) => findIn(list, r).id))]
  if (ids.includes(t.id)) throw new Error(`${t.id} can’t wait on itself`)
  const byId = new Map(list.map((x) => [x.id, x]))
  const reaches = (from: string, seen = new Set<string>()): boolean => {
    if (from === t.id) return true
    if (seen.has(from)) return false
    seen.add(from)
    return (byId.get(from)?.blockedBy ?? []).some((b) => reaches(b, seen))
  }
  const loop = ids.find((b) => reaches(b))
  if (loop) throw new Error(`${loop} already waits on ${t.id}; that would be a loop`)
  t.blockedBy = ids
}

function nowReady(dir: string, done: Ticket, list: Ticket[]): void {
  const byId = new Map(list.map((x) => [x.id, x]))
  for (const x of list) {
    if (!(x.blockedBy ?? []).includes(done.id) || !isReady(x, byId)) continue
    appendPost(dir, { channel: x.coordinator, thread: x.id, from: BOARD, kind: 'system', body: `Ready: ${done.id} is done, nothing else blocks it` })
    notify(dir, audience(x, ''), `${x.id} “${quote(x.title, 60)}” is ready to claim: ${done.id} is done.`)
  }
}

export function boardAct(ctx: BoardCtx, coordinator: string, action: string, a: Record<string, unknown> = {}, rawWho?: unknown): unknown {
  if (!BOARD_ACTIONS.includes(action as BoardAction)) throw new Error(`No board action ${action}; one of ${BOARD_ACTIONS.join(', ')}`)
  if (!coordinator) throw new Error('Name the board (its coordinator’s chat id)')
  const h = holderOf(ctx, rawWho)
  const str = (v: unknown) => (v == null ? '' : String(v)).trim()
  if (action === 'read') {
    const v = boardView(ctx, coordinator)
    const tasks = a.include_done ? v.tasks : v.tasks.filter((t) => t.column !== 'done')
    return {
      channel: v.channel,
      tasks: tasks.map((t) => ({ id: t.id, title: t.title, column: t.column, ...(t.ready ? { ready: true } : {}), ...(t.labels.length ? { labels: t.labels } : {}), ...(t.openBlockers.length ? { waitingOn: t.openBlockers } : {}), ...(t.lease ? { lease: { holder: who(t.lease.holder), until: t.lease.until } } : {}), ...(t.posts ? { posts: t.posts } : {}) })),
      schedules: v.schedules.map((s) => ({ id: s.id, thread: s.thread, due: s.due, by: who(s.by) }))
    }
  }
  if (action === 'thread') {
    const v = boardThread(ctx, coordinator, a.ticket ?? a.thread)
    return { task: v.task, posts: v.posts.slice(-Number(a.limit ?? 40)).map((p) => ({ at: p.at, from: who(p.from), kind: p.kind, body: p.body, ...(p.schema ? { schema: p.schema, data: p.data } : {}) })), schedules: v.schedules }
  }
  if (action === 'schedule') return schedule(ctx, coordinator, h, a)
  if (action === 'unschedule') {
    const id = str(a.id)
    const list = readSchedules(ctx.dir)
    const s = list.find((x) => x.id === id && x.channel === coordinator && !x.firedAt)
    if (!s) throw new Error(`No pending follow-up ${id}`)
    if (h.id !== 'you' && s.by.id !== h.id) throw new Error('Only who set a follow-up cancels it')
    writeSchedules(ctx.dir, list.filter((x) => x !== s))
    return { cancelled: id }
  }
  if (action === 'post' && !str(a.ticket ?? a.thread)) return post(ctx, coordinator, h, null, a)

  const tickets = load(ctx)
  const list = mine(tickets, coordinator)
  const byId = new Map(list.map((t) => [t.id, t]))
  const now = new Date()
  const save = () => writeTicketsRaw(ctx.dir, tickets)

  if (action === 'add') {
    const t0 = createTicket(ctx.dir, coordinator, h.id === 'you' ? 'you' : 'agent', { title: str(a.title), note: str(a.note) || null })
    const fresh = syncTickets(ctx.dir)
    const t = fresh.find((x) => x.id === t0.id)!
    const scope = mine(fresh, coordinator)
    if (a.labels !== undefined) t.labels = cleanLabels(a.labels)
    if (a.blockedBy !== undefined) setBlockers(t, cleanRefs(a.blockedBy), scope)
    if (h.id !== 'you') t.creator = h.id
    addWatcher(t, h.id, ctx.dir)
    writeTicketsRaw(ctx.dir, fresh)
    return brief(t, new Map(scope.map((x) => [x.id, x])))
  }

  if (action === 'claim') {
    let t: Ticket | undefined
    if (str(a.ticket)) {
      t = findIn(list, a.ticket)
      if (t.column === 'done') throw new Error(`${t.id} is done`)
      if (leaseLive(t.lease) && t.lease!.holder.id !== h.id) throw new Error(`${t.id} is claimed by ${who(t.lease!.holder)} until ${t.lease!.until}`)
      const waits = openBlockers(t, byId)
      if (waits.length) throw new Error(`${t.id} waits on ${waits.join(', ')}; claim it once they are done`)
    } else {
      const label = str(a.label).toLowerCase()
      t = list.filter((x) => isReady(x, byId) && (!label || (x.labels ?? []).some((l) => l.toLowerCase() === label))).sort((x, y) => x.createdAt.localeCompare(y.createdAt))[0]
      if (!t) {
        const todo = list.filter((x) => x.column === 'todo')
        return { claimed: null, note: todo.length ? `Nothing ready: ${todo.length} in To do, all claimed or waiting on blockers` : 'Nothing in To do' }
      }
    }
    const until = new Date(now.getTime() + leaseMs(a.lease)).toISOString()
    t.lease = { holder: h, claimedAt: now.toISOString(), until }
    t.assignee = h
    t.column = 'doing'
    t.updatedAt = now.toISOString()
    addWatcher(t, h.id, ctx.dir)
    save()
    appendPost(ctx.dir, { channel: coordinator, thread: t.id, from: h, kind: 'system', body: `${who(h)} claimed it (lease to ${hhmm(until)} UTC)` })
    notify(ctx.dir, audience(t, h.id), `${who(h)} claimed ${t.id} “${quote(t.title, 60)}”.`)
    return { claimed: brief(t, byId), note: `Lease to ${until}; renew before then (renew), or it goes back to To do` }
  }

  const t = findIn(list, a.ticket ?? a.thread)

  if (action === 'renew') {
    if (!canManage(t, h)) throw new Error(`${t.id} isn’t yours: ${t.lease ? `${who(t.lease.holder)} holds it` : 'nobody holds it; claim it'}`)
    if (!t.lease && t.column !== 'doing') throw new Error(`${t.id} has no claim to renew; claim it`)
    const holder = t.lease?.holder ?? h
    const until = new Date(now.getTime() + leaseMs(a.lease)).toISOString()
    t.lease = { holder, claimedAt: t.lease?.claimedAt ?? now.toISOString(), until }
    t.assignee = holder
    t.updatedAt = now.toISOString()
    save()
    return { renewed: t.id, until }
  }

  if (action === 'release') {
    if (!canManage(t, h)) throw new Error(`${t.id} isn’t yours to release`)
    t.lease = null
    t.assignee = null
    if (t.column === 'doing') t.column = 'todo'
    t.updatedAt = now.toISOString()
    save()
    appendPost(ctx.dir, { channel: coordinator, thread: t.id, from: h, kind: 'system', body: `${who(h)} released it${str(a.body) ? `: ${quote(str(a.body), 300)}` : ''}` })
    notify(ctx.dir, audience(t, h.id), `${who(h)} released ${t.id} “${quote(t.title, 60)}”; it is back in To do.`)
    return { released: t.id }
  }

  if (action === 'complete') {
    if (!canManage(t, h) && (t.lease || t.assignee)) throw new Error(`${t.id} is ${who((t.lease?.holder ?? t.assignee)!)}’s; only they or Owner complete it`)
    t.column = 'done'
    t.lease = null
    t.assignee = t.assignee ?? h
    t.updatedAt = now.toISOString()
    if (a.pr !== undefined && str(a.pr)) {
      const m = /pull\/(\d+)|^#?(\d+)$/.exec(str(a.pr))
      if (m) t.pr = { number: Number(m[1] ?? m[2]), url: m[1] ? str(a.pr) : null }
    }
    save()
    if (str(a.body)) appendPost(ctx.dir, { channel: coordinator, thread: t.id, from: h, kind: 'text', body: str(a.body).slice(0, MAX_BODY) })
    appendPost(ctx.dir, { channel: coordinator, thread: t.id, from: h, kind: 'system', body: `${who(h)} completed it` })
    notify(ctx.dir, audience(t, h.id), `${who(h)} completed ${t.id} “${quote(t.title, 60)}”${str(a.body) ? `: ${quote(str(a.body))}` : ''}.`)
    nowReady(ctx.dir, t, list)
    return { completed: t.id }
  }

  if (action === 'post') return post(ctx, coordinator, h, t, a)

  if (action === 'watch' || action === 'unwatch') {
    const id = h.id
    if (action === 'watch') {
      if (!live(ctx.dir).has(id)) throw new Error('Only a Neurath chat can watch a thread (its replies wake it); from the CLI, poll with thread')
      addWatcher(t, id, ctx.dir)
    } else t.watchers = (t.watchers ?? []).filter((x) => x !== id)
    save()
    return { [action === 'watch' ? 'watching' : 'unwatched']: t.id }
  }

  if (action === 'set') {
    const changed: string[] = []
    const before = (t.labels ?? []).join(',')
    if (a.labels !== undefined) t.labels = cleanLabels(a.labels)
    for (const l of cleanLabels(a.add_labels)) if (!(t.labels ?? []).includes(l)) t.labels = [...(t.labels ?? []), l]
    const drop = new Set(cleanLabels(a.remove_labels).map((l) => l.toLowerCase()))
    if (drop.size) t.labels = (t.labels ?? []).filter((l) => !drop.has(l.toLowerCase()))
    if ((t.labels ?? []).join(',') !== before) changed.push(`labels ${(t.labels ?? []).join(', ') || '(none)'}`)
    if (a.blockedBy !== undefined) {
      setBlockers(t, cleanRefs(a.blockedBy), list)
      changed.push(`waits on ${(t.blockedBy ?? []).join(', ') || 'nothing'}`)
    }
    if (a.title !== undefined && str(a.title)) {
      t.title = str(a.title).slice(0, 160)
      changed.push('title')
    }
    if (a.note !== undefined) {
      t.note = str(a.note) || null
      changed.push('note')
    }
    if (!changed.length) return { ...brief(t, byId), note: 'Nothing changed' }
    t.updatedAt = now.toISOString()
    save()
    appendPost(ctx.dir, { channel: coordinator, thread: t.id, from: h, kind: 'system', body: `${who(h)} set ${changed.join('; ')}` })
    notify(ctx.dir, audience(t, h.id), `${who(h)} changed ${t.id} “${quote(t.title, 60)}”: ${changed.join('; ')}.`)
    return brief(t, byId)
  }
  throw new Error(`No board action ${action}`)
}

function post(ctx: BoardCtx, coordinator: string, h: BoardHolder, t: Ticket | null, a: Record<string, unknown>): unknown {
  const body = String(a.body ?? a.message ?? '').trim().slice(0, MAX_BODY)
  const schema = a.schema ? String(a.schema).trim() : ''
  let data: unknown
  if (schema) {
    data = typeof a.data === 'string' ? safeJson(a.data) : a.data
    const bad = checkPostData(schema, data)
    if (bad) throw new Error(`Not posted: ${bad}`)
  }
  if (!body && !schema) throw new Error('A post needs a body (or a schema and data)')
  const p = appendPost(ctx.dir, { channel: coordinator, thread: t?.id ?? null, from: h, kind: schema ? 'structured' : 'text', body: body || summarize(schema, data), ...(schema ? { schema, data } : {}) })
  if (t) {
    if (h.id !== 'you' && h.id !== t.chat && live(ctx.dir).has(h.id) && !(t.watchers ?? []).includes(h.id)) {
      const tickets = syncTickets(ctx.dir)
      const x = tickets.find((y) => y.id === t.id && y.coordinator === coordinator)
      if (x) {
        addWatcher(x, h.id, ctx.dir)
        writeTicketsRaw(ctx.dir, tickets)
      }
    }
    notify(ctx.dir, audience(t, h.id), `${who(h)} on ${t.id} “${quote(t.title, 60)}”${schema ? ` (${schema})` : ''}: ${quote(p.body, 400)}`)
  }
  return { posted: p.id, thread: p.thread, at: p.at }
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    throw new Error('data is a JSON object')
  }
}

function summarize(schema: string, data: unknown): string {
  const d = (data ?? {}) as Record<string, unknown>
  return `${schema}: ${Object.entries(d).map(([k, v]) => `${k} ${String(v)}`).join(', ')}`
}

function schedule(ctx: BoardCtx, coordinator: string, h: BoardHolder, a: Record<string, unknown>): unknown {
  const body = String(a.body ?? a.message ?? '').trim().slice(0, MAX_BODY)
  if (!body) throw new Error('A follow-up needs a message')
  let due: number
  if (a.at) {
    due = Date.parse(String(a.at))
    if (!Number.isFinite(due)) throw new Error('at is an ISO time')
  } else {
    const ms = parseDuration(a.in ?? '')
    if (!ms) throw new Error('in is like 5m, 30s, 2h (or at, an ISO time)')
    due = Date.now() + ms
  }
  if (due - Date.now() > MAX_SCHEDULE_MS) throw new Error('A follow-up is at most 7 days out')
  const ref = String(a.ticket ?? a.thread ?? '').trim()
  let thread: string | null = null
  if (ref) thread = findIn(mine(syncTickets(ctx.dir), coordinator), ref).id
  const s: BoardSchedule = { id: `F-${randomUUID().slice(0, 6)}`, channel: coordinator, thread, by: h, body, due: new Date(Math.max(due, Date.now())).toISOString(), createdAt: new Date().toISOString(), firedAt: null }
  writeSchedules(ctx.dir, [...readSchedules(ctx.dir), s])
  appendPost(ctx.dir, { channel: coordinator, thread, from: h, kind: 'system', body: `${who(h)} set a follow-up for ${hhmm(s.due)} UTC: ${quote(body, 200)}` })
  return { scheduled: s.id, due: s.due, note: live(ctx.dir).has(h.id) ? 'It wakes you then with this message, and posts it on the thread' : 'It posts on the thread then; poll the thread to see it' }
}

export function boardTick(ctx: BoardCtx, now = Date.now()): { expired: boolean; fired: string[] } {
  const cached = cachedTickets(ctx.dir)
  const expired = leaseDue(cached, now)
  const tickets = expired ? load(ctx, now) : cached
  const list = readSchedules(ctx.dir)
  const due = list.filter((s) => !s.firedAt && Date.parse(s.due) <= now)
  if (!due.length) return { expired, fired: [] }
  const at = new Date(now).toISOString()
  for (const s of due) s.firedAt = at
  writeSchedules(ctx.dir, list)
  for (const s of due) {
    const t = s.thread ? tickets.find((x) => x.id === s.thread && x.coordinator === s.channel) : undefined
    appendPost(ctx.dir, { channel: s.channel, thread: s.thread, from: s.by, kind: 'followup', body: s.body })
    notify(ctx.dir, [s.by.id], `Your scheduled follow-up ${s.id}${t ? ` on ${t.id} “${quote(t.title, 60)}”` : ''} (set at ${hhmm(s.createdAt)} UTC): ${s.body}`)
  }
  return { expired, fired: due.map((s) => s.id) }
}
