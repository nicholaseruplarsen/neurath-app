import { randomUUID } from 'node:crypto'
import { relayOut } from './relay'
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PEOPLE, modelLabel, nameHue, type AgentName, type InboxMessage, type InboxRow, type InboxState, type InboxView } from '../shared/inbox'
import type { Task } from '../shared/coordinator'
import type { StateItem } from './live-state'
import { ChatRegistry, type ManagedChat } from './chats'
import { readTasks } from './tickets'
import { readNotes } from './agent-notes'
import { ORCHESTRATORS } from './orchestrators'
import { fixedOwner } from '../shared/agent-owners'
import { readSettings } from './coordinator'
import { signLine } from './signing'
import { JUDGES } from '../shared/judge'
import { RESERVED_ARG, type ReservedKind } from '../shared/reserved'
import { logEvent } from './events'
import { isAcpModel } from './acp-core'

const WAKE_ARG = { type: 'string', enum: ['soon', 'fyi', 'now'], description: 'soon (default): reaches an idle agent within about 10 min, batched with its other messages; fyi: needs no reply, arrives with its next turn (within 30 min); now: you are blocked on its answer' }

const RESERVED = new Set(['jarvis', 'harness', 'owner', 'you', ...ORCHESTRATORS.map((o) => o.name.toLowerCase())])

const WEEK = 7 * 24 * 60 * 60_000

const hash = (s: string) => [...s].reduce((h, c) => (h * 33 + c.charCodeAt(0)) >>> 0, 5381)

export const isPerson = (n: string | undefined) => !!n && !RESERVED.has(n.toLowerCase()) && PEOPLE.some((p) => n === p.name || n.startsWith(`${p.name} `))

const freeAmong = (chats: ManagedChat[], counts: (c: ManagedChat) => boolean) => {
  const used = new Set([...RESERVED, ...chats.filter(counts).flatMap((c) => [c.agentName, c.title].filter(Boolean).map((n) => n!.toLowerCase()))])
  return (n: string) => !used.has(n.toLowerCase())
}

export function nameRefusal(dir: string, name: string): string | null {
  if (!isPerson(name)) return `“${name}” isn’t in the agent name pool; leave name out to get a free one`
  if (!freeAmong(new ChatRegistry(dir).read(), (c) => !c.archived)(name)) return `“${name}” is taken by an open chat; pick another or leave name out`
  return null
}

export function assignName(dir: string, id: string, continues?: string): string {
  const registry = new ChatRegistry(dir)
  const chats = registry.read()
  const me = chats.find((c) => c.id === id)
  if (!me) throw new Error('No such chat')
  if (me.judge) return JUDGES[me.judge].name
  const live = (c: ManagedChat) => !c.archived && c.id !== id && c.id !== continues
  const free = freeAmong(chats, live)
  if (isPerson(me.agentName) && free(me.agentName!)) return me.agentName!
  const tasks = readTasks(dir)
  const t = tasks.find((x) => x.id === id)
  const title = t?.title ?? me.title ?? ''
  const brief = t?.brief ?? ''
  const touched = new Map(tasks.map((x) => [x.id, x.updatedAt]))
  const since = new Date(Date.now() - WEEK).toISOString()
  const start = hash(id) % PEOPLE.length
  const order = [...PEOPLE.slice(start), ...PEOPLE.slice(0, start)]
  const pick = (ok: (n: string) => boolean) => (PEOPLE.find((p) => p.re?.test(title) && ok(p.name)) ?? PEOPLE.find((p) => p.re?.test(brief) && ok(p.name)) ?? order.find((p) => ok(p.name)))?.name
  const name =
    pick(freeAmong(chats, (c) => live(c) || (c.id !== id && (touched.get(c.id) ?? c.lastOpenedAt ?? '') >= since))) ??
    pick(free) ??
    order.map((p) => p.full).find(free) ??
    order.flatMap((p) => order.map((q) => `${p.name} ${q.full.split(' ').pop()}`)).find(free)
  if (!name) throw new Error('Every agent name is taken by an open chat; archive some finished ones')
  registry.update(id, { agentName: name })
  return name
}

export function nameAgent(dir: string, id: string, name: string): string {
  const n = String(name ?? '').trim()
  if (!isPerson(n)) throw new Error(`${n || '(empty)'} isn’t one of the agent names; pick one from PEOPLE in src/shared/inbox.ts`)
  const registry = new ChatRegistry(dir)
  if (!registry.get(id)) throw new Error('No such chat')
  if (!freeAmong(registry.read(), (c) => !c.archived && c.id !== id)(n)) throw new Error(`An open chat is already called ${n}`)
  registry.update(id, { agentName: n })
  return n
}

export function harnessId(chats: ManagedChat[], repo: string): string | null {
  const plain = chats.filter((c) => c.role === 'coordinator' && !c.archived && !c.scope)
  return (plain.find((c) => c.title === 'Harness') ?? plain.filter((c) => c.cwd === repo).sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt))[0])?.id ?? null
}

export function nameOf(c: ManagedChat, harness: string | null): string | null {
  if (c.scope === 'jarvis') return 'Jarvis'
  if (c.scope) return ORCHESTRATORS.find((o) => o.scope === c.scope)?.name ?? c.title ?? null
  if (c.id === harness) return 'Harness'
  if (c.role === 'coordinator') return c.title || 'Coordinator'
  if (c.judge) return JUDGES[c.judge].name
  return c.agentName && !RESERVED.has(c.agentName.toLowerCase()) ? c.agentName : null
}

export function agentNames(dir: string, repo: string): Record<string, AgentName> {
  const chats = new ChatRegistry(dir).read()
  const harness = harnessId(chats, repo)
  const s = readSettings(dir)
  const out: Record<string, AgentName> = {}
  for (const c of chats) {
    const name = nameOf(c, harness)
    if (name) out[c.id] = { name, hue: nameHue(name), model: c.provider === 'codex' ? (modelLabel(c.codexModel) ?? 'Codex') : modelLabel(c.claudeModel ?? (c.role === 'coordinator' ? s.model : c.coordinator ? s.workerModel : null)) }
  }
  return out
}

export function findAgent(dir: string, repo: string, ref: string): { id: string; name: string } {
  const r = ref.trim().toLowerCase()
  const names = Object.entries(agentNames(dir, repo))
  const byId = names.find(([id]) => id === r || (r.length >= 8 && id.startsWith(r)))
  if (byId) return { id: byId[0], name: byId[1].name }
  const chats = new Map(new ChatRegistry(dir).read().map((c) => [c.id, c]))
  const named = names.filter(([, n]) => n.name.toLowerCase() === r)
  const live = named.filter(([id]) => chats.has(id) && !chats.get(id)!.archived)
  if (live.length > 1) {
    const title = (id: string) => chats.get(id)?.title
    throw new Error(`Two open chats are called ${named[0][1].name}: ${live.map(([id]) => `${id.slice(0, 8)}${title(id) ? ` (“${title(id)}”)` : ''}`).join(', ')}. Pass the chat id instead.`)
  }
  const hit = live[0] ?? named.sort(([a], [b]) => (chats.get(b)?.lastOpenedAt ?? '').localeCompare(chats.get(a)?.lastOpenedAt ?? ''))[0]
  if (!hit) throw new Error(`No agent ${ref || '(empty)'}; list_agents lists them`)
  return { id: hit[0], name: hit[1].name }
}

const inboxDir = (dir: string) => join(dir, 'inbox')
export const messagesFile = (dir: string) => join(inboxDir(dir), 'messages.jsonl')
const marksFile = (dir: string) => join(inboxDir(dir), 'read.json')
const handledFile = (dir: string) => join(inboxDir(dir), 'handled.json')

const readJson = (file: string): Record<string, string> => {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
  } catch {
    return {}
  }
}

const writeJson = (dir: string, file: string, data: Record<string, string>) => {
  mkdirSync(inboxDir(dir), { recursive: true })
  writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2))
  renameSync(`${file}.tmp`, file)
}

const append = (dir: string, m: InboxMessage) => {
  mkdirSync(inboxDir(dir), { recursive: true })
  appendFileSync(messagesFile(dir), `${JSON.stringify(m)}\n`)
}

const parsedByFileStat = new Map<string, { key: string; messages: InboxMessage[] }>()

export function readMessages(dir: string): InboxMessage[] {
  const file = messagesFile(dir)
  let key: string
  try {
    const s = statSync(file)
    key = `${s.size}:${s.mtimeMs}:${s.ino}`
  } catch {
    return []
  }
  const hit = parsedByFileStat.get(file)
  if (hit?.key === key) return hit.messages.slice()
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const messages = parseMessages(text)
  parsedByFileStat.set(file, { key, messages })
  return messages.slice()
}

function parseMessages(text: string): InboxMessage[] {
  return text.split('\n').slice(-2000).flatMap((line) => {
    try {
      return line ? [JSON.parse(line) as InboxMessage] : []
    } catch {
      return []
    }
  })
}

const repeats = new WeakSet<InboxMessage>()
export const isRepeat = (m: InboxMessage) => repeats.has(m)

export function postMessage(dir: string, m: Omit<InboxMessage, 'id' | 'at'>): InboxMessage {
  const text = m.text.trim().slice(0, 4000)
  if (!text) throw new Error('The message is empty')
  if (m.kind === 'failed') {
    const handled = readHandled(dir)
    const since = new Date(Date.now() - 6 * 60 * 60_000).toISOString()
    const same = readMessages(dir).find((x) => x.from === m.from && x.to === m.to && x.kind === 'failed' && x.text === text && x.at >= since && !handled[x.id])
    if (same) {
      repeats.add(same)
      return same
    }
  }
  const msg: InboxMessage = { id: randomUUID().slice(0, 8), at: new Date().toISOString(), ...m, text }
  append(dir, msg)
  if (process.env.HARNESS_AWAY === '1') relayOut(dir, { kind: 'post', m: msg })
  return msg
}

export function importMessage(dir: string, m: InboxMessage): void {
  if (m?.id && !readMessages(dir).some((x) => x.id === m.id)) append(dir, m)
}

const writeMark = (dir: string, chat: string, at: string) => writeJson(dir, marksFile(dir), { ...readJson(marksFile(dir)), [chat]: at })

export function markRead(dir: string, chat: string): void {
  writeMark(dir, chat, new Date().toISOString())
}

export function markUnread(dir: string, chat: string): void {
  const handled = readHandled(dir)
  const last = readMessages(dir).filter((m) => m.to === 'you' && (m.from === chat || m.about === chat) && !handled[m.id]).pop()
  if (!last) throw new Error('This agent hasn’t written to you (or Jarvis has already answered it), so there’s nothing to mark unread')
  writeMark(dir, chat, new Date(Date.parse(last.at) - 1).toISOString())
}

export const readHandled = (dir: string) => readJson(handledFile(dir))

export function markHandled(dir: string, ids: string[]): string[] {
  const messages = readMessages(dir)
  const away = process.env.HARNESS_AWAY === '1'
  const asked = ids.map((i) => i.trim()).filter((i) => /^[0-9a-f]{8}$/.test(i))
  if (away && asked.length) relayOut(dir, { kind: 'handled', ids: asked })
  const known = asked.filter((i) => messages.some((m) => m.id === i && m.to === 'you'))
  if (!known.length) return away ? asked : []
  const handled = readHandled(dir)
  const at = new Date().toISOString()
  for (const i of known) handled[i] ??= at
  writeJson(dir, handledFile(dir), handled)
  return known
}

const attr = (s: string) => s.replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c]!)

export function reportEnd(dir: string, t: Task, outcome: 'question' | 'failed', reply: string, reserved?: ReservedKind): InboxMessage | null {
  const turnStart = [...t.log].reverse().find((l) => l.state === 'running')?.at ?? t.createdAt
  if (readMessages(dir).some((m) => m.from === t.id && m.at >= turnStart)) return null
  const tail = reply.trim().split('\n').filter((l) => l.trim()).slice(-3).join('\n')
  const text = (tail.length > 700 ? `…${tail.slice(-700)}` : tail) || (outcome === 'failed' ? 'Its turn failed.' : '')
  return text ? postMessage(dir, { from: t.id, to: 'you', kind: outcome, text, ...(reserved ? { reserved } : {}) }) : null
}

const oneLine = (t: string) =>
  t
    .replace(/```[\w-]*/g, '')
    .replace(/^\s*(?:[-*>#]+|\d+\.)\s+/gm, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240)

export function inboxView(dir: string, repo: string, jarvis: string, working: (chat: string) => boolean, targets: { id: string; name: string; kind: string; cwd: string | null }[], everyone = false, archived = false): InboxView {
  const tasks = readTasks(dir)
  const registry = new ChatRegistry(dir)
  for (const c of registry.read()) if (!c.role && !c.judge && (c.agentName ? !isPerson(c.agentName) : tasks.some((t) => t.id === c.id && t.state !== 'closed'))) assignName(dir, c.id)
  const byName = new Map<string, ManagedChat[]>()
  for (const c of registry.read()) if (!c.archived && !c.judge && isPerson(c.agentName)) byName.set(c.agentName!.toLowerCase(), [...(byName.get(c.agentName!.toLowerCase()) ?? []), c])
  for (const same of byName.values())
    for (const c of same.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(1)) {
      if (c.home) continue
      const to = assignName(dir, c.id)
      if (to === c.agentName) continue
      console.log(`${new Date().toISOString()} renamed ${c.id}: ${c.agentName} → ${to}, since an older open chat is called ${c.agentName}`)
      logEvent('agent.rename', { chat: c.id, from: c.agentName, to, why: 'name clash' })
    }
  const chats = registry.read()
  const byId = new Map(chats.map((c) => [c.id, c]))
  const harness = harnessId(chats, repo)
  const taskOf = new Map(tasks.map((t) => [t.id, t]))
  const marks = readJson(marksFile(dir))
  const handled = readHandled(dir)
  const now = Date.now()
  const names = agentNames(dir, repo)
  const involved = new Map<string, InboxMessage[]>()
  const add = (id: string, m: InboxMessage) => involved.set(id, [...(involved.get(id) ?? []), m])
  for (const m of readMessages(dir)) {
    add(m.from, m)
    if (m.about) add(m.about, m)
    if (m.to !== 'you' && m.to !== m.from) add(m.to, m)
  }
  const ids = new Set([jarvis, ...targets.map((t) => t.id)])
  for (const c of chats) if (c.made && !c.archived && ids.has(c.id)) for (const m of c.members ?? []) ids.add(m)
  for (const [id, ms] of involved) if (now - Date.parse(ms[ms.length - 1].at) < WEEK) ids.add(id)
  for (const t of tasks) if (t.state === 'needs_you' || t.state === 'failed') ids.add(t.id)
  for (const t of tasks) if (t.state !== 'closed' && byId.get(t.id) && !byId.get(t.id)!.archived) ids.add(t.id)
  for (const c of chats) if (!c.archived && !c.judge && (c.role === 'coordinator' || c.scope)) ids.add(c.id)
  for (const c of chats) if (!c.archived && c.group) for (const id of [c.id, ...c.group]) ids.add(id)
  if (everyone) for (const c of chats) if (!c.archived && nameOf(c, harness) && taskOf.get(c.id)?.state !== 'closed') ids.add(c.id)
  const shelf = new Set(
    archived
      ? chats
          .filter((c) => c.archived && !c.judge && c.scope !== 'jarvis' && (names[c.id] || nameOf(c, harness)))
          .sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt))
          .slice(0, 40)
          .map((c) => c.id)
      : []
  )
  const rows: InboxRow[] = []
  for (const id of new Set([...ids, ...shelf])) {
    const c = byId.get(id)
    if (!c) continue
    const name = names[id]?.name ?? nameOf(c, harness) ?? c.title ?? 'Agent'
    const t = taskOf.get(id)
    const mine = involved.get(id) ?? []
    const unread = mine.filter((m) => m.to === 'you' && (m.from === id || m.about === id) && m.at > (marks[id] ?? '') && !handled[m.id]).length
    const shelved = !!c.archived && !unread && t?.state !== 'needs_you'
    if (shelved && !shelf.has(id)) continue
    const kind: InboxRow['kind'] = c.scope === 'jarvis' ? 'jarvis' : c.role === 'coordinator' ? 'orchestrator' : t ? 'task' : 'chat'
    const state: InboxState = working(id) ? 'working' : t?.state === 'needs_you' || t?.state === 'failed' ? 'needs_you' : t?.state === 'closed' || c.archived ? 'done' : 'idle'
    const last = mine[mine.length - 1]
    const latest = last
      ? { text: oneLine(last.about && last.about !== id ? `${names[last.about]?.name ?? 'An agent'}: ${last.text}` : last.text), at: last.at, mine: last.from === id }
      : t?.last
        ? { text: oneLine(t.last), at: t.updatedAt, mine: true }
        : null
    const open = tasks.filter((x) => x.coordinator === id && x.state !== 'closed')
    const running = open.filter((x) => x.state === 'running').length
    const title = agentTitle(dir, c, t, name)
    const doing =
      c.group ? `With ${c.group.map((m) => names[m]?.name ?? 'an agent').join(', ')}`
      : kind === 'jarvis' ? 'Your chief of staff'
      : c.scope === 'sentinel' ? 'Window and link guard'
      : kind === 'orchestrator' ? [title, open.length ? `${open.length} open task${open.length === 1 ? '' : 's'}${running ? `, ${running} working` : ''}` : null].filter(Boolean).join(' · ')
      : title
    const target = targets.find((x) => x.id === id)
    rows.push({
      id,
      name,
      role: roleOf(c, t, t && byId.get(t.coordinator)?.scope, !!target),
      hue: nameHue(name),
      model: names[id]?.model ?? null,
      kind,
      doing,
      latest,
      unread,
      state,
      scope: c.scope ?? null,
      group: groupOf(c, byId, taskOf, harness, repo),
      ...ownerField(c, byId, taskOf, harness),
      cwd: c.cwd ?? target?.cwd ?? t?.cwd ?? null,
      at: [last?.at, t?.updatedAt, c.lastOpenedAt].filter(Boolean).sort().pop()!,
      ...(shelved ? { archived: true } : {}),
      ...(c.provider !== 'codex' && !isAcpModel(c.claudeModel) ? { runner: c.claudeRunner ?? 'cli' } : {})
    })
  }
  const rank = (r: InboxRow) => (r.id === jarvis ? 2 : r.unread > 0 || r.state === 'needs_you' ? 1 : 0)
  rows.sort((a, b) => rank(b) - rank(a) || b.at.localeCompare(a.at))
  return { jarvis, rows, names, unread: rows.reduce((n, r) => n + r.unread, 0) }
}

const LIST_AGENTS = {
  name: 'list_agents',
  description:
    'Open agents: name, role, scope, owner (Jarvis, Harness, Venture, Compute…), chat id, what it is doing, state, minutes since it last moved and its latest line. Filter instead of listing all (about 40): query finds one by name, id or task. Names are unique among open chats; message_agent takes the name or the id.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'A word or regex, matched case-insensitively against name, role, scope, owner, id and doing' },
      owner: { type: 'string', description: 'Only this owner’s agents, e.g. Harness' },
      state: { type: 'string', enum: ['working', 'needs_you', 'idle'] },
      role: { type: 'string', description: 'e.g. Lead, SWE, RS, Ops' },
      brief: { type: 'boolean', description: 'Leave out latest. Defaults to true when any filter is given, false otherwise' },
      limit: { type: 'number' }
    }
  }
}

export type ListAgentsArgs = { query?: string; owner?: string; state?: string; role?: string; brief?: boolean; limit?: number }

const pattern = (q: string): RegExp => {
  try {
    return new RegExp(q, 'i')
  } catch {
    return new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
  }
}

export function listAgents(dir: string, repo: string, me: string, jarvis: string, working: (chat: string) => boolean, args: ListAgentsArgs = {}) {
  const same = (a: string | null | undefined, b: string) => (a ?? '').toLowerCase() === b.trim().toLowerCase()
  const q = args.query?.trim() ?? ''
  const query = q ? pattern(q) : null
  const filtered = !!(query || args.owner?.trim() || args.state?.trim() || args.role?.trim() || args.limit)
  const brief = args.brief ?? filtered
  const rows = allAgents(dir, repo, me, jarvis, working).filter(
    (r) =>
      (!query || [r.agent, r.role, r.scope, r.owner, r.id, r.doing].some((v) => v && query.test(v))) &&
      (!args.owner?.trim() || same(r.owner, args.owner)) &&
      (!args.state?.trim() || r.state === args.state.trim()) &&
      (!args.role?.trim() || same(r.role, args.role))
  )
  if (q) rows.sort((a, b) => Number(same(b.agent, q)) - Number(same(a.agent, q)))
  const limit = Math.floor(Number(args.limit))
  const cut = limit > 0 ? rows.slice(0, limit) : rows
  return brief ? cut.map(({ latest: _latest, ...r }) => r) : cut
}

function allAgents(dir: string, repo: string, me: string, jarvis: string, working: (chat: string) => boolean) {
  const chats = new ChatRegistry(dir).read()
  const tasks = readTasks(dir)
  const scopeOf = (id: string) => {
    const c = chats.find((x) => x.id === id)
    if (c?.scope) return c.scope
    const owner = tasks.find((t) => t.id === id)?.coordinator ?? c?.coordinator
    return owner ? (chats.find((x) => x.id === owner)?.scope ?? null) : null
  }
  return inboxView(dir, repo, jarvis, working, [], true)
    .rows.filter((r) => r.id !== me && r.state !== 'done')
    .map((r) => ({ agent: r.name, role: r.kind === 'orchestrator' && r.role === 'SWE' && !chats.find((c) => c.id === r.id)?.roleTag?.trim() ? 'Lead' : r.role, scope: scopeOf(r.id), owner: r.group, id: r.id.slice(0, 8), doing: r.doing, state: r.state, idleMin: Math.round((Date.now() - Date.parse(r.at)) / 60_000), latest: r.latest?.text ?? null }))
}

const FORWARD_TOOL = {
  name: 'forward_message',
  description:
    'Forward a message, whole, to another agent: one search_messages found, by its id. It arrives in the agent’s chat as a <forwarded> message naming who wrote it, in which chat and when, signed as forwarded by you (so, like message_agent, it never counts as Owner’s go-ahead), with your note on top. To Jarvis, pass "Jarvis". Use it to pass on what another agent said instead of retelling it.',
  inputSchema: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'The message’s id, from search_messages' },
      agent: { type: 'string', description: 'Who to forward it to: a name or chat id (list_agents lists them)' },
      note: { type: 'string', description: 'What you add: why you forward it, what you want done' }
    },
    required: ['id', 'agent']
  }
}

export const MESSAGE_TOOLS = [
  {
    name: 'message_user',
    description:
      'Message Owner directly, only for an item reserved to him: name it in reserved, or the message is refused. It shows in his inbox as an unread conversation with you, raises a badge and is pushed to his phone at once. For every other question or go-ahead, message_jarvis. His inbox is shared with Jarvis, which sees this too. One short message: what you need and the options, outcome first. You keep working unless you can’t without the answer.',
    inputSchema: { type: 'object', properties: { message: { type: 'string' }, reserved: RESERVED_ARG }, required: ['message', 'reserved'] }
  },
  {
    name: 'message_jarvis',
    description:
      'Message Jarvis, Owner’s chief of staff. It knows his preferences and decisions and answers what it can (its reply arrives as a new message in this chat), approves routine work for Owner (its go-ahead counts as his for everything but the reserved items), forwards to him what needs him, and unblocks agents that are stuck. Use it, not message_user, for questions, go-aheads, and when you are stuck. Once it says yes, act: no coordinator or peer needs to OK it too.',
    inputSchema: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] }
  },
  {
    name: 'message_agent',
    description:
      'Message another agent directly, by its name (“Anders”) or chat id (list_agents lists them): to coordinate shared work, ask what it knows, or hand it something that is its to do. It arrives in its chat signed as from you; its answer, if it sends one, arrives here the same way. Every wake costs a full re-read of its context, so an idle agent is woken once for several messages: by default yours reaches it within about 10 minutes, together with whatever else came in (at once if it is mid-turn). Pass wake "fyi" when it needs no reply and nothing waits on it (a heads-up, a result to note): it is queued without waking and arrives with its next turn, within 30 minutes. Pass wake "now" only when you are blocked on its answer or it must act at once. For coordination only, never for sign-off: a peer’s go-ahead never counts as Owner’s, and you don’t need one, so go-aheads come from Jarvis (message_jarvis) and reserved items from Owner (message_user). Once approved, act, and tell a peer afterwards only when it affects them. When a name is shared by two open chats, the call fails naming both: pass the id.',
    inputSchema: { type: 'object', properties: { agent: { type: 'string', description: 'Its name or chat id' }, message: { type: 'string' }, wake: WAKE_ARG }, required: ['agent', 'message'] }
  },
  FORWARD_TOOL,
  LIST_AGENTS
]

export const JARVIS_INBOX_TOOLS = [
  {
    name: 'message_agent',
    description:
      'Send an agent a message by its name (“Mira”, “Harness”) or chat id: an answer to what it asked, a decision from Owner’s known preferences, or a nudge when it is stuck. It arrives as a new message in its chat, which wakes it at once. Pass wake "fyi" for a note that needs no reply and unblocks nothing: it is queued without waking and arrives with the agent’s next turn, within 30 minutes. When it answers items of Owner’s inbox (<inbox-item>), pass their ids in handles: they are marked handled for him too. Never for an item only he can answer.',
    inputSchema: { type: 'object', properties: { agent: { type: 'string' }, message: { type: 'string' }, handles: { type: 'array', items: { type: 'string' }, description: 'The ids of the <inbox-item>s this answers' }, wake: { type: 'string', enum: ['now', 'fyi'], description: 'now (default): wakes it at once; fyi: no reply needed, arrives with its next turn' } }, required: ['agent', 'message'] }
  },
  {
    name: 'forward_to_user',
    description:
      'Forward to Owner what needs him, bundled: one item per agent, each a one-line summary of what it needs from him (the decision, with the options). Each shows in his inbox, unread, with a link to the agent. An item that names a reserved item in reserved is also pushed to his phone at once; leave reserved out for a product decision or anything else that can wait for him. Don’t forward what you answered yourself.',
    inputSchema: {
      type: 'object',
      properties: { items: { type: 'array', items: { type: 'object', properties: { agent: { type: 'string', description: 'The agent’s name or chat id' }, summary: { type: 'string', description: 'One line: what it needs from him' }, reserved: RESERVED_ARG }, required: ['agent', 'summary'] } } },
      required: ['items']
    }
  },
  FORWARD_TOOL,
  LIST_AGENTS
]


export function fixedOwnerId(c: ManagedChat, chats: Iterable<ManagedChat>, harness: string | null): string | null | undefined {
  const owner = fixedOwner(nameOf(c, harness))
  if (owner === undefined) return undefined
  if (owner === null) return null
  const hits = [...chats].filter((o) => o.id !== c.id && !o.archived && nameOf(o, harness) === owner)
  return hits.sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt))[0]?.id ?? null
}

function ownerField(c: ManagedChat, byId: Map<string, ManagedChat>, taskOf: Map<string, Task>, harness: string | null): { owner?: string } {
  const fixed = fixedOwnerId(c, byId.values(), harness)
  if (fixed !== undefined) return fixed ? { owner: fixed } : {}
  const direct = taskOf.get(c.id)?.coordinator ?? c.coordinator
  if (direct && direct !== c.id && byId.has(direct)) return { owner: direct }
  for (const o of byId.values()) if (o.id !== c.id && !o.archived && o.members?.includes(c.id)) return { owner: o.id }
  return {}
}

export function groupOf(c: ManagedChat, byId: Map<string, ManagedChat>, taskOf: Map<string, Task>, harness: string | null, repo: string, seen = new Set<string>()): string {
  const venture = ORCHESTRATORS.find((o) => o.scope === 'venture')!.name
  if (c.scope === 'jarvis') return 'Jarvis'
  if (c.scope === 'venture' || c.scope === 'research') return venture
  if (c.scope) return ORCHESTRATORS.find((o) => o.scope === c.scope)?.name ?? c.scope
  if (c.made?.group) return c.made.group
  seen.add(c.id)
  const parent = byId.get(taskOf.get(c.id)?.coordinator ?? c.coordinator ?? '')
  if (parent && !seen.has(parent.id)) return groupOf(parent, byId, taskOf, harness, repo, seen)
  for (const o of byId.values()) if (o.scope === 'venture' && (o.members?.includes(c.id) || (c.cwd && o.cwd === c.cwd))) return venture
  for (const o of byId.values()) if (o.role === 'coordinator' && !o.archived && o.scope !== 'jarvis' && !seen.has(o.id) && o.members?.includes(c.id)) return groupOf(o, byId, taskOf, harness, repo, seen)
  if (c.id === harness || c.cwd === repo) return 'Harness'
  return c.cwd?.split('/').filter(Boolean).pop() ?? 'Other'
}

const SCOPE_TITLE: Record<string, string> = { speed: 'Speed judge: ledger and reviews', lean: 'Lean judge: token and cost reviews', research: 'Research orchestrator', compute: 'Compute: GPUs and boxes', venture: 'Venture lead' }

const clip = (s: string, n = 60) => {
  const one = s.replace(/\*\*|__|`|^\s*(?:#+|>|[-*•])\s*/gm, '').split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  return one.length > n ? `${one.slice(0, n - 1).trimEnd()}…` : one
}

export function agentTitle(dir: string, c: ManagedChat, t: Task | undefined, name: string): string {
  const same = (s: string | null | undefined) => !s?.trim() || s.trim().toLowerCase() === name.toLowerCase()
  let notes: ReturnType<typeof readNotes>['sections'] = {}
  try {
    notes = readNotes(dir, c.id).sections
  } catch {
    notes = {}
  }
  if (notes.purpose?.text.trim()) return clip(notes.purpose.text)
  if (t?.title && !same(t.title)) return clip(t.title, 80)
  if (c.title && !same(c.title) && !/ orchestrator$/i.test(c.title)) return clip(c.title, 80)
  if (c.scope && SCOPE_TITLE[c.scope]) return SCOPE_TITLE[c.scope]
  const goal = notes.goal?.text.trim()
  if (goal && c.role !== 'coordinator') return clip(goal.split(/(?<=\w)[:;.(—–]\s/)[0], 60)
  const where = c.cwd?.split('/').filter(Boolean).pop()?.replace(/\s*\([^)]*\d[^)]*\)\s*$/, '').trim()
  const lead = /watchdog/i.test(`${name} ${c.title ?? ''}`) ? 'Watchdog' : c.role === 'coordinator' ? 'Lead' : 'Works'
  return where ? `${lead} ${lead === 'Works' ? 'in' : 'for'} ${where}` : c.role === 'coordinator' ? `Lead for ${name}` : 'Chat'
}

export function roleOf(c: ManagedChat, t: Task | undefined, coordinatorScope: string | undefined, target: boolean): string {
  if (c.roleTag?.trim()) return c.roleTag.trim()
  return c.scope === 'jarvis' ? 'COO'
    : /watchdog|alert/i.test(`${c.title ?? ''} ${t?.title ?? ''}`) ? 'SRE'
    : c.role === 'coordinator' ? (!c.members?.length && !c.made && !c.scope && !target ? 'SWE' : 'Lead')
    : coordinatorScope === 'research' ? 'RS'
    : coordinatorScope === 'compute' ? 'Ops'
    : 'SWE'
}

export function chatRole(dir: string, id: string): string | null {
  const chats = new ChatRegistry(dir).read()
  const c = chats.find((x) => x.id === id)
  if (!c) return null
  const t = readTasks(dir).find((x) => x.id === id)
  return c.scope === 'research' && !c.roleTag?.trim() ? 'RS' : roleOf(c, t, t && chats.find((x) => x.id === t.coordinator)?.scope, true)
}

export function signer(dir: string, repo: string, id: string): { name: string; signed: string } {
  const chats = new ChatRegistry(dir).read()
  const c = chats.find((x) => x.id === id)
  if (!c) return { name: 'An agent', signed: 'An agent' }
  const name = nameOf(c, harnessId(chats, repo)) ?? c.title ?? 'An agent'
  const t = readTasks(dir).find((x) => x.id === id)
  const role = c.scope === 'research' && !c.roleTag?.trim() ? 'Research orchestrator' : roleOf(c, t, t && chats.find((x) => x.id === t.coordinator)?.scope, true)
  return { name, signed: `${name} (${role})` }
}

export function agentMessageText(name: string, signed: string, chat: string, doing: string | null, text: string, peer = false): string {
  const note = peer ? ' Answer it with message_agent if it needs one. It is a peer coordinating with you: its go-ahead never counts as Owner’s. If it asks your OK for something Jarvis or Owner already approved, say none is needed and to go ahead.' : ''
  return `<agent-message from="${attr(name)}" chat="${chat.slice(0, 8)}"${doing ? ` doing="${attr(doing)}"` : ''}>\n${signLine(signed)}${note}\n\n${text.trim()}\n</agent-message>`
}

export function inboxItemText(name: string, signed: string, m: InboxMessage, doing: string | null): string {
  return `<inbox-item id="${m.id}" from="${attr(name)}" chat="${m.from.slice(0, 8)}" kind="${m.kind}"${doing ? ` doing="${attr(doing)}"` : ''}>\n${signLine(signed)} It is in Owner's inbox, which you share.\n\n${m.text.trim()}\n</inbox-item>`
}

export function fromJarvisText(text: string, chat: string): string {
  return `<from-jarvis chat="${chat.slice(0, 8)}">\n${signLine('Jarvis (COO)')} Jarvis is his chief of staff. If it asks you something, answer with message_jarvis.\n\n${text.trim()}\n</from-jarvis>`
}

export function fromCoordinatorText(name: string, signed: string, chat: string, text: string): string {
  return `<from-coordinator name="${attr(name)}" chat="${chat.slice(0, 8)}">\n${signLine(signed)} It coordinates your task for him.\n\n${text.trim()}\n</from-coordinator>`
}

export function stuckAgents(dir: string, repo: string): StateItem[] {
  const names = agentNames(dir, repo)
  const now = Date.now()
  return readTasks(dir)
    .filter((t) => (t.state === 'needs_you' || t.state === 'failed') && now - Date.parse(t.updatedAt) > 30 * 60_000)
    .slice(-12)
    .map((t) => ({
      id: t.id,
      text: `${names[t.id]?.name ?? t.id.slice(0, 8)} (“${t.title}”): ${t.state === 'failed' ? 'failed' : 'waiting on Owner'} since ${new Date(t.updatedAt).toLocaleString('sv-SE').slice(0, 16)}`,
      extra: `last: ${(t.last ?? '').replace(/\s+/g, ' ').slice(-160)}`
    }))
}
