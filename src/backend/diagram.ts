import { closeSync, openSync, readSync, statSync } from 'node:fs'
import type { DiagramFlow, DiagramNode, DiagramState, DiagramView } from '../shared/diagram'
import { JUDGES, type JudgeReview } from '../shared/judge'
import type { Task } from '../shared/coordinator'
import { ChatRegistry, type ManagedChat } from './chats'
import { harnessCoordinator, jarvisSends, targets } from './jarvis'
import { fixedOwnerId, groupOf, nameOf, roleOf } from './inbox'
import { readTasks } from './tickets'
import { RESEARCH_LEADS, researchOwner } from './orchestrators'

const CLOSED_SHOWN_MS = 20 * 60_000
const STANDING_MS = 7 * 24 * 60 * 60_000
const FLOWS_MS = 6 * 60 * 60_000
const FLOWS_MAX = 80
const TAIL_BYTES = 3 * 1024 * 1024
const TEXT_MAX = 600

const SEND_TOOLS = /(?:^|__)(send_to_orchestrator|start_task|send_to_task|send_to_chat)$/

export interface DiagramDeps {
  dir: string
  repo: string
  working: (chat: string) => boolean
  logOf: (chat: string) => string | null
  judges: { speed: () => JudgeReview[]; research: () => JudgeReview[] }
  tasks?: Task[]
  doneTickets?: Set<string>
}

export function diagramView(d: DiagramDeps): DiagramView {
  const registry = new ChatRegistry(d.dir)
  const chats = registry.read()
  const raw = d.tasks ?? readTasks(d.dir)
  const ticketDone = new Set(raw.filter((t) => t.state !== 'closed' && t.state !== 'running' && d.doneTickets?.has(t.id) && !d.working(t.id)).map((t) => t.id))
  const tasks = raw.map((t) => (ticketDone.has(t.id) ? { ...t, state: 'closed' as const } : t))
  const now = Date.now()
  const byId = new Map(chats.map((c) => [c.id, c]))
  const openChat = (id: string) => ticketDone.has(id) && !!byId.get(id) && !byId.get(id)!.archived
  const hidden = (t: Task) => t.state === 'closed' && now - Date.parse(t.updatedAt) > CLOSED_SHOWN_MS && !openChat(t.id)
  const taskOf = new Map(tasks.map((t) => [t.id, t]))
  const executive = (c: ManagedChat) => !c.made?.company && /^C[A-Z]O$/.test(c.roleTag?.trim() ?? '')
  const jarvis = chats.find((c) => c.scope === 'jarvis' && !c.archived)
  const reportsTo = (id: string): string | undefined => chats.find((e) => !e.archived && e.id !== id && executive(e) && e.reports?.includes(id))?.id
  const harnessId = harnessCoordinator(chats, d.repo)?.id ?? null
  const roleFor = (id: string, target: boolean): string | undefined => {
    const c = byId.get(id)
    if (!c) return undefined
    const t = taskOf.get(id)
    return roleOf(c, t, t ? byId.get(t.coordinator)?.scope : undefined, target)
  }
  const nodes: DiagramNode[] = [{ id: 'you', kind: 'you', name: 'Owner', role: 'CEO', parent: null, state: 'idle', scope: null, cwd: null, at: null }]
  const seen = new Set<string>(['you'])
  const coordinators: string[] = []
  const add = (n: DiagramNode) => {
    if (seen.has(n.id)) return
    seen.add(n.id)
    nodes.push(n)
  }
  const chatState = (c: ManagedChat): DiagramState => {
    if (d.working(c.id)) return 'working'
    const mine = tasks.filter((t) => t.coordinator === c.id && t.state !== 'closed')
    return mine.some((t) => t.state === 'needs_you' || t.state === 'failed') ? 'needs_you' : 'idle'
  }
  const cro = researchOwner(chats)
  const researchLead = (name: string) => (cro ? RESEARCH_LEADS.find((l) => l.name === name) : undefined)
  const chatNode = (c: ManagedChat, kind: DiagramNode['kind'], name: string, parent: string) => {
    const role = kind === 'judge' ? 'Judge' : roleFor(c.id, true)
    const rl = parent === cro?.id ? researchLead(name) : undefined
    add({ id: c.id, kind, name, ...(role ? { role } : {}), ...(rl ? { doing: `${rl.project} research lead` } : {}), parent, state: chatState(c), scope: c.scope ?? null, cwd: c.cwd ?? null, at: c.lastOpenedAt ?? null })
    coordinators.push(c.id)
  }
  const members = (c: ManagedChat, depth: number) => {
    if (depth > 2) return
    for (const id of c.members ?? []) {
      const m = chats.find((x) => x.id === id && !x.archived)
      if (!m || seen.has(m.id) || m.scope === 'jarvis') continue
      chatNode(m, 'chat', nameOf(m, harnessId) ?? m.title ?? m.id.slice(0, 8), executive(m) ? (jarvis?.id ?? 'you') : c.id)
      members(m, depth + 1)
    }
  }

  if (jarvis) chatNode(jarvis, 'jarvis', 'Jarvis', 'you')
  const leads = targets(d.dir, d.repo)
  const leadOf = (t: (typeof leads)[number]): string => {
    const fixed = fixedOwnerId(t.chat, chats, harnessId)
    if (fixed !== undefined) return fixed ?? jarvis?.id ?? 'you'
    if (t.kind !== 'project' && t.chat.scope !== 'research') return (executive(t.chat) ? undefined : reportsTo(t.chat.id)) ?? jarvis?.id ?? 'you'
    const group = groupOf(t.chat, byId, taskOf, harnessId, d.repo)
    const home = group === t.name ? undefined : leads.find((x) => x !== t && x.name === group && x.kind !== 'project' && x.chat.scope !== 'research')
    return home?.chat.id ?? jarvis?.id ?? 'you'
  }
  const sorted = [...leads.filter((t) => leadOf(t) === (jarvis?.id ?? 'you')), ...leads.filter((t) => leadOf(t) !== (jarvis?.id ?? 'you'))]
  for (const t of sorted) {
    chatNode(t.chat, 'orchestrator', t.name, leadOf(t))
    members(t.chat, 1)
  }

  const addTasks = () => {
    for (let grew = true; grew; ) {
      grew = false
      for (const t of tasks) {
        if (seen.has(t.id) || !seen.has(t.coordinator)) continue
        if (hidden(t)) continue
        const chat = chats.find((c) => c.id === t.id)
        const agent = chat?.agentName
        const role = roleFor(t.id, false)
        add({ id: t.id, kind: 'task', name: agent ?? t.title, ...(agent ? { doing: t.title } : {}), ...(role ? { role } : {}), parent: t.coordinator, state: taskState(t, d.working(t.id)), ...(openChat(t.id) ? { open: true } : {}), ...(waits(t, d.working(t.id)) ? { waiting: true as const } : {}), scope: null, cwd: t.cwd, at: t.updatedAt })
        if (chat?.role === 'coordinator') coordinators.push(t.id)
        grew = true
      }
    }
  }
  addTasks()

  const harness = harnessCoordinator(chats, d.repo)
  const research = chats.find((c) => c.scope === 'research' && !c.archived)
  const judge = (id: string, { name, role }: { name: string; role: string | null }, parent: string | undefined, reviews: () => JudgeReview[], since?: string) => {
    let last: JudgeReview | undefined
    try {
      last = reviews()[0]
    } catch {
      return
    }
    if ((!last && !since) || !parent || !seen.has(parent)) return
    const state = last?.state === 'running' ? 'working' : last?.state === 'failed' ? 'failed' : 'idle'
    add({ id, kind: 'judge', name, ...(role ? { doing: role } : {}), role: 'Judge', parent, state, scope: null, cwd: null, at: last ? (last.finishedAt ?? last.startedAt) : (since ?? null) })
  }
  const speed = chats.find((c) => c.scope === 'speed' && !c.archived)
  const speedLead = (speed && reportsTo(speed.id)) || harness?.id
  judge('judge:speed', JUDGES.speed, speedLead && seen.has(speedLead) ? speedLead : harness?.id, d.judges.speed, speed?.createdAt)
  judge('judge:research', JUDGES.research, research?.id, d.judges.research)
  if (speed && seen.has('judge:speed'))
    for (const t of tasks) {
      if (t.coordinator !== speed.id || seen.has(t.id) || hidden(t)) continue
      const agent = chats.find((c) => c.id === t.id)?.agentName
      add({ id: t.id, kind: 'task', name: agent ?? t.title, ...(agent ? { doing: t.title } : {}), role: roleFor(t.id, false) ?? 'SWE', parent: 'judge:speed', state: taskState(t, d.working(t.id)), ...(openChat(t.id) ? { open: true } : {}), scope: null, cwd: t.cwd, at: t.updatedAt })
    }
  const lean = chats.find((c) => c.scope === 'lean' && !c.archived)
  const leanLead = lean ? [reportsTo(lean.id), harness?.id].find((p): p is string => !!p && seen.has(p)) : undefined
  if (lean && leanLead && !seen.has(lean.id)) {
    chatNode(lean, 'judge', JUDGES.lean.name, leanLead)
    for (const t of tasks) {
      if (t.coordinator !== lean.id || seen.has(t.id) || hidden(t)) continue
      const agent = chats.find((c) => c.id === t.id)?.agentName
      add({ id: t.id, kind: 'task', name: agent ?? t.title, ...(agent ? { doing: t.title } : {}), role: roleFor(t.id, false) ?? 'SWE', parent: lean.id, state: taskState(t, d.working(t.id)), ...(openChat(t.id) ? { open: true } : {}), scope: null, cwd: t.cwd, at: t.updatedAt })
    }
  }

  for (let grew = true; grew; ) {
    grew = false
    for (const c of chats) {
      if (seen.has(c.id) || c.archived || c.judge || c.scope === 'jarvis' || c.scope === 'lean' || (c.scope === 'speed' && seen.has('judge:speed'))) continue
      const t = taskOf.get(c.id)
      const tagged = !!c.roleTag?.trim()
      const recent = now - Date.parse(t?.updatedAt ?? c.lastOpenedAt ?? '') < STANDING_MS
      if (!(tagged || c.scope || (c.role === 'coordinator' && (recent || tasks.some((x) => x.coordinator === c.id && x.state !== 'closed'))))) continue
      if (t?.state === 'closed' && !tagged) continue
      const name = nameOf(c, harness?.id ?? null)
      if (!name) continue
      const lead = [t?.coordinator, c.coordinator, chats.find((o) => !o.archived && o.members?.includes(c.id))?.id].find((p): p is string => !!p && seen.has(p))
      const group = groupOf(c, byId, taskOf, harness?.id ?? null, d.repo)
      const fixed = fixedOwnerId(c, chats, harness?.id ?? null)
      const parent = fixed !== undefined ? (fixed && seen.has(fixed) ? fixed : jarvis?.id ?? 'you') : executive(c) ? (jarvis?.id ?? 'you') : lead ?? nodes.find((n) => n.kind === 'orchestrator' && n.name === group)?.id ?? jarvis?.id ?? 'you'
      chatNode(c, c.scope === 'sentinel' ? 'judge' : 'chat', name, parent)
      grew = true
    }
    addTasks()
  }

  const ids = nodes.map((n) => n.id)
  const resolve = (ref: string): string | null => (ref ? (ids.find((id) => id === ref || (ref.length >= 8 && id.startsWith(ref))) ?? null) : null)
  const viaJarvis = new Set<string>()
  if (jarvis) for (const s of jarvisSends(d.logOf(jarvis.id))) viaJarvis.add(`${s.to}:${head(s.text)}`)
  const flows: DiagramFlow[] = []
  for (const chat of coordinators) {
    const log = d.logOf(chat)
    if (!log) continue
    for (const f of logFlows(log)) {
      if (now - Date.parse(f.at) > FLOWS_MS) continue
      if (f.from === 'you' && viaJarvis.has(`${chat.slice(0, 8)}:${head(f.text)}`)) continue
      const from = f.from === 'self' ? chat : f.from === 'you' ? 'you' : resolve(f.from)
      const to = f.to === 'self' ? chat : resolve(f.to)
      if (!from || !to || from === to) continue
      flows.push({ ...f, id: `${chat}:${f.id}`, from, to })
    }
  }
  flows.sort((a, b) => a.at.localeCompare(b.at))
  return { nodes, flows: flows.slice(-FLOWS_MAX) }
}

function taskState(t: Task, working: boolean): DiagramState {
  if (t.state === 'closed') return 'done'
  if (working || t.state === 'running') return 'working'
  if (t.state === 'needs_you') return 'needs_you'
  if (t.state === 'failed') return 'failed'
  return 'idle'
}

const waits = (t: Task, working: boolean): boolean => !working && (t.state === 'waiting' || t.state === 'paused')

const head = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, 200)
const clip = (t: string) => {
  const s = t.trim()
  return s.length > TEXT_MAX ? `${s.slice(0, TEXT_MAX)}…` : s
}

type RawFlow = Omit<DiagramFlow, 'from' | 'to'> & { from: string; to: string }

type Calls = Map<string, { at: string; tool: string; text: string; ref: string }>

const flowCache = new Map<string, { ino: number; offset: number; cut: boolean; flows: RawFlow[]; calls: Calls }>()
const FLOWS_KEPT = 1000

function logFlows(log: string): RawFlow[] {
  let size: number
  let ino: number
  try {
    const st = statSync(log)
    size = st.size
    ino = st.ino
  } catch {
    return []
  }
  let c = flowCache.get(log)
  if (!c || c.ino !== ino || size < c.offset) {
    const offset = Math.max(0, size - TAIL_BYTES)
    c = { ino, offset, cut: offset > 0, flows: [], calls: new Map() }
    flowCache.set(log, c)
  }
  if (size === c.offset) return c.flows
  const { text, consumed } = completeLines(log, c.offset, size, c.cut)
  if (consumed) c.cut = false
  c.offset += consumed
  if (text) {
    c.flows.push(...parseFlows(text, c.calls))
    if (c.flows.length > FLOWS_KEPT) c.flows = c.flows.slice(-FLOWS_KEPT)
  }
  return c.flows
}

function completeLines(path: string, start: number, end: number, cut: boolean): { text: string; consumed: number } {
  const buf = Buffer.alloc(end - start)
  const fd = openSync(path, 'r')
  try {
    readSync(fd, buf, 0, buf.length, start)
  } finally {
    closeSync(fd)
  }
  const last = buf.lastIndexOf(10)
  if (last < 0) return { text: '', consumed: 0 }
  const first = cut ? buf.indexOf(10) + 1 : 0
  return { text: buf.toString('utf8', first, last), consumed: last + 1 }
}

function parseFlows(text: string, calls: Calls = new Map()): RawFlow[] {
  const out: RawFlow[] = []
  for (const line of text.split('\n')) {
    const isResult = line.includes('"tool_use_id"')
    const relevant = line.includes('send_to_') || line.includes('start_task') || (isResult ? [...calls.keys()].some((id) => line.includes(id)) : line.includes('"type":"user"'))
    if (!relevant) continue
    let rec: any
    try {
      rec = JSON.parse(line)
    } catch {
      continue
    }
    if (rec?.isMeta || rec?.isSidechain) continue
    const at: string = rec?.timestamp ?? ''
    if (!at) continue
    const content = rec?.message?.content
    if (rec.type === 'user' && typeof content === 'string') {
      const f = received(content, at, rec.uuid ?? at)
      if (f) out.push(f)
      continue
    }
    if (!Array.isArray(content)) continue
    for (const c of content) {
      if (c?.type === 'tool_use' && typeof c.name === 'string') {
        const m = SEND_TOOLS.exec(c.name)
        if (!m) continue
        const input = c.input ?? {}
        calls.set(c.id, { at, tool: m[1], text: String(input.message ?? input.brief ?? ''), ref: String(input.task ?? input.chat ?? input.orchestrator ?? '') })
      } else if (c?.type === 'tool_result' && calls.has(c.tool_use_id)) {
        const call = calls.get(c.tool_use_id)!
        calls.delete(c.tool_use_id)
        if (c.is_error) continue
        const raw = typeof c.content === 'string' ? c.content : Array.isArray(c.content) ? c.content.map((x: any) => x?.text ?? '').join('') : ''
        let res: any
        try {
          res = JSON.parse(raw)
        } catch {
          continue
        }
        const to = typeof res?.id === 'string' ? res.id : call.ref
        out.push({ id: c.tool_use_id, at: call.at, from: 'self', to, kind: call.tool === 'start_task' ? 'task' : 'message', text: clip(call.text) })
      } else if (rec.type === 'user' && c?.type === 'text' && typeof c.text === 'string') {
        const f = received(c.text, at, rec.uuid ?? at)
        if (f) out.push(f)
      }
    }
  }
  return out
}

function received(text: string, at: string, id: string): RawFlow | null {
  const t = text.trimStart()
  const task = /^<task-update task="([\w-]+)"[^>]*>\n?([\s\S]*?)(?:<\/task-update>|$)/.exec(t)
  if (task) return { id, at, from: task[1], to: 'self', kind: 'update', text: clip(task[2]) }
  const chat = /^<chat-update [^>]*\bid="([\w-]+)"[^>]*>\n?([\s\S]*?)(?:<\/chat-update>|$)/.exec(t)
  if (chat) return { id, at, from: chat[1], to: 'self', kind: 'update', text: clip(chat[2]) }
  const routed = /^<from-orchestrator[^>]*>/.test(t)
  if (routed || t.startsWith('<') || t.startsWith('Caveat:') || t.startsWith('[Request interrupted')) return null
  return { id, at, from: 'you', to: 'self', kind: 'message', text: clip(t) }
}
