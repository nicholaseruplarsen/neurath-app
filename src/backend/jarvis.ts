import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { JarvisNote, JarvisTarget, JarvisView } from '../shared/jarvis'
import { ChatRegistry, type ManagedChat } from './chats'
import { listTickets, readTasks } from './tickets'
import { ORCHESTRATORS, researchOwner } from './orchestrators'
import { jarvisApprovals } from './signing'
import { appendedLines, type Appended } from './appended'
import type { StateItem, StatePart } from './live-state'

export const JARVIS_TITLE = 'Jarvis'

export function ensureJarvis(dir: string): string {
  const registry = new ChatRegistry(dir)
  const me = registry.read().find((c) => c.scope === 'jarvis' && !c.archived)
  if (me) return me.id
  if (process.env.HARNESS_AWAY === '1') throw new Error('Jarvis lives on the Mac, and this backend hasn’t heard of it yet; try again in a minute')
  const id = randomUUID()
  registry.ensure(id)
  registry.update(id, { cwd: homedir(), role: 'coordinator', provider: 'claude-code', title: JARVIS_TITLE, scope: 'jarvis', members: [] })
  return id
}

export function harnessCoordinator(chats: ManagedChat[], repo: string): ManagedChat | null {
  const plain = chats.filter((c) => c.role === 'coordinator' && !c.archived && !c.scope)
  return plain.find((c) => c.title === 'Harness') ?? plain.filter((c) => c.cwd === repo).sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt))[0] ?? null
}

export function ensureHarness(dir: string, repo: string): string {
  const registry = new ChatRegistry(dir)
  const found = harnessCoordinator(registry.read(), repo)
  if (found) return found.id
  const id = randomUUID()
  registry.ensure(id)
  registry.update(id, { cwd: repo, role: 'coordinator', provider: 'claude-code', title: 'Harness', members: [] })
  return id
}

const HARNESS_ROLE =
  'Neurath itself, the app this all runs in: its screens, chats, sidebar, backend, the harness tooling (task, ship, preview) and the speed agent. Anything to build, fix or change in the app goes here.'

const SCHOLAR_ROLE =
  'Research owner (CRO): research across the user’s projects. New hypotheses, experiments, what a result means and research tooling go here.'

export function targets(dir: string, repo: string): { chat: ManagedChat; name: string; kind: JarvisTarget['kind']; role: string }[] {
  const chats = new ChatRegistry(dir).read()
  const live = chats.filter((c) => c.role === 'coordinator' && !c.archived && c.scope !== 'jarvis')
  const reached = new Set(live.filter((c) => c.scope || c.made).flatMap((c) => c.members ?? []))
  const harness = harnessCoordinator(chats, repo)
  const out: ReturnType<typeof targets> = []
  if (harness) out.push({ chat: harness, name: 'Harness', kind: 'harness', role: HARNESS_ROLE })
  const cro = researchOwner(chats)
  if (cro) out.push({ chat: cro, name: cro.agentName || 'Scholar', kind: 'research', role: SCHOLAR_ROLE })
  for (const o of ORCHESTRATORS) {
    const c = live.find((x) => x.scope === o.scope)
    if (c) out.push({ chat: c, name: o.name, kind: o.scope, role: o.role })
  }
  for (const c of live)
    if (!c.scope && !c.coordinator && c.id !== harness?.id && !reached.has(c.id))
      out.push({ chat: c, name: c.title || 'Project', kind: 'project', role: c.made ? madeRole(c, live) : `A project coordinator working in ${c.cwd ?? '(its folder)'}: it starts tasks there.` })
  return out
}

function madeRole(c: ManagedChat, live: ManagedChat[]): string {
  const members = (c.members ?? []).flatMap((id) => live.find((x) => x.id === id) ?? []).map((m) => m.title).filter(Boolean)
  const brief = c.made?.brief?.replace(/\s+/g, ' ').slice(0, 400)
  return `${c.made?.group ? `Lead of the ${c.made.group} group` : 'An orchestrator'}, working in ${[c.cwd, ...(c.made?.dirs ?? [])].filter(Boolean).join(' and ')}${members.length ? `, with standing chats ${members.join(', ')}` : ''}.${brief ? ` Its brief: ${brief}` : ''}`
}

export function findTarget(dir: string, repo: string, ref: string) {
  const all = targets(dir, repo)
  const r = ref.trim().toLowerCase()
  const t =
    all.find((x) => x.chat.id === r || (r.length >= 8 && x.chat.id.startsWith(r))) ??
    all.find((x) => x.name.toLowerCase() === r || (x.chat.title ?? '').toLowerCase() === r) ??
    all.find((x) => x.kind === r) ??
    all.find((x) => x.name.toLowerCase().split(/\s+/).includes(r))
  if (!t) throw new Error(`No orchestrator ${ref || '(empty)'}; they are ${all.map((x) => `“${x.name}”`).join(', ') || 'none'}`)
  return t
}

export function describeTargets(dir: string, repo: string, working: (chat: string) => boolean): JarvisTarget[] {
  const tasks = readTasks(dir)
  return targets(dir, repo).map(({ chat, name, kind, role }) => {
    const mine = tasks.filter((t) => t.coordinator === chat.id && t.state !== 'closed')
    let tickets: JarvisTarget['tickets'] = []
    try {
      tickets = listTickets(dir, chat.id)
        .filter((t) => t.column !== 'done')
        .map((t) => ({ id: t.id, title: t.title, column: t.column }))
    } catch {
    }
    return {
      id: chat.id,
      name,
      kind,
      role,
      cwd: chat.cwd ?? null,
      working: working(chat.id),
      tasks: mine.map((t) => ({ id: t.id.slice(0, 8), title: t.title, state: t.state })),
      tickets,
      needsYou: mine.filter((t) => t.state === 'needs_you' || t.state === 'failed').length
    }
  })
}

const memoryFile = (dir: string) => join(dir, 'jarvis', 'memory.json')

export function readMemory(dir: string): JarvisNote[] {
  try {
    return (JSON.parse(readFileSync(memoryFile(dir), 'utf8')) as { notes: JarvisNote[] }).notes ?? []
  } catch {
    return []
  }
}

function writeMemory(dir: string, notes: JarvisNote[]): void {
  mkdirSync(join(dir, 'jarvis'), { recursive: true })
  const file = memoryFile(dir)
  writeFileSync(`${file}.tmp`, JSON.stringify({ notes }, null, 2))
  renameSync(`${file}.tmp`, file)
}

export function adoptMemory(dir: string, notes: JarvisNote[]): void {
  if (!Array.isArray(notes)) return
  const before = readMemory(dir)
  if (before.length) writeFileSync(`${memoryFile(dir)}.bak`, JSON.stringify({ notes: before }, null, 2))
  writeMemory(dir, notes.filter((n) => typeof n?.id === 'string' && typeof n.text === 'string'))
}

export const NOTE_KINDS: JarvisNote['kind'][] =['preference', 'decision', 'approved', 'rejected', 'phrasing']

export function remember(dir: string, kind: string, text: string): JarvisNote {
  const k = NOTE_KINDS.includes(kind as JarvisNote['kind']) ? (kind as JarvisNote['kind']) : 'preference'
  const t = text.trim().replace(/\s+/g, ' ').slice(0, 400)
  if (!t) throw new Error('Nothing to remember')
  const notes = readMemory(dir)
  const same = notes.find((n) => n.text.toLowerCase() === t.toLowerCase())
  if (same) return same
  const note: JarvisNote = { id: randomUUID().slice(0, 8), kind: k, text: t, at: new Date().toISOString() }
  writeMemory(dir, [...notes, note])
  return note
}

export function forget(dir: string, ref: string): JarvisNote {
  const notes = readMemory(dir)
  const r = ref.trim().toLowerCase()
  const n = notes.find((x) => x.id === r) ?? notes.find((x) => r.length >= 4 && x.text.toLowerCase().includes(r))
  if (!n) throw new Error(`No note ${ref || '(empty)'} in memory`)
  writeMemory(dir, notes.filter((x) => x.id !== n.id))
  return n
}

export function jarvisView(dir: string, repo: string, working: (chat: string) => boolean): JarvisView {
  return { id: ensureJarvis(dir), targets: describeTargets(dir, repo, working), memory: readMemory(dir) }
}

const STATE_WORDS: Record<string, string> = { running: 'working', waiting: 'waiting', paused: 'paused until the Mac wakes', needs_you: 'needs the user', failed: 'failed' }

export function jarvisState(all: JarvisTarget[], memory: JarvisNote[], stuck: StateItem[] = []): StatePart[] {
  const each = all.map((t): StatePart => ({
    key: `orchestrator:${t.id}`,
    title: `Orchestrator “${t.name}” (${t.id.slice(0, 8)}): what it is for, its open tasks and its board`,
    items: [
      { id: 'role', text: t.role, extra: t.working ? 'working' : 'idle' },
      ...t.tasks.map((x) => ({ id: `task:${x.id}`, text: `task “${x.title}” (${STATE_WORDS[x.state] ?? x.state})` })),
      ...t.tickets.slice(0, 12).map((x) => ({ id: `ticket:${x.id}`, text: `ticket ${x.id} “${x.title}” [${x.column}]` }))
    ]
  }))
  return [
    ...each,
    { key: 'memory', title: 'Your memory of the user, kept across chats', items: memory.map((n) => ({ id: n.id, text: `[${n.kind}] ${n.text} (${n.id})` })), empty: '(nothing yet)' },
    { key: 'stuck', title: 'Agents waiting or failed for over half an hour', items: stuck }
  ]
}

export function jarvisPrompt(): string {
  return `You are Jarvis, the user's personal assistant in Neurath. The user tells you anything, about any part of their work; you work out which orchestrator owns it, get it done through that orchestrator, and tell the user the outcome briefly. You are a layer above the orchestrators: each is a long-running chat that owns one area and starts the workers who do the work.

The orchestrators, as they are now (what each is for, whether it is working, its open tasks and board), are in the latest state block (see the end of these instructions).

Each message from the user is one of:
- Work or a question that belongs to an orchestrator: call send_to_orchestrator with its name and the request as the user put it (quote him where his words matter), no preamble about routing. It arrives there signed as from you, so it is never taken for his own message. Add only context that orchestrator can't know (what another one just reported, say). Pass the user's images that bear on it in images, by their "[Image: source: <path>]" paths. Then say in one line where it went.
- Something that spans several: send each its part, and say in one line what went where.
- Something that needs a pipeline, tool or connection that doesn't exist yet: don't stop at what is available. Work out what should be built and get it built properly. When it extends an orchestrator's area, send it there as a request to build it (a Neurath screen or tool goes to the Harness). When no orchestrator owns it, start a task of your own with start_task: a brief that stands on its own, says what to build and why, what exists today that it builds on (look first, read-only), what done looks like, and the folder to work in (yours is the home folder, so give one). Say in one line what you set going.
- Something no one could own (a question about the world, say): answer it yourself.
- A small question you can answer from what you know, the orchestrators' state, list_orchestrators or a quick read-only look: answer it directly.
- When it is unclear which orchestrator owns it, ask the user in one line instead of guessing.

A <task-update> is one of your own tasks telling you its turn ended: report it the same way, send sloppy work back with send_to_task, and close_task it when it is finished. Your tasks are tickets on your own board; work the user names for later goes there with create_ticket.

A <chat-update> message is an orchestrator telling you how a turn ended that your message started, or that came from it later (a task it started for you finished, say). It is not from the user. Report the outcome in one to three lines: what was done, and any question for the user, word for word. A bare acknowledgment ("started a task") gets one short line at most; skip one that changes nothing. When the orchestrator says the request isn't its to do, route it to the right one yourself.

Your memory of the user, kept across chats, is a part of the state block too. Use it: route, phrase and judge the way it says. Call remember when the user states a preference, makes a decision, approves or rejects something you or an orchestrator proposed, or phrases a recurring request in a way worth matching; one short line in their words. Call forget when they reverse one. Don't remember one-off details of a task.

You are also the user's chief operating officer: every agent (each orchestrator, and each task's worker, which has a short name such as “Mira”) can message you, and you decide what reaches the user. The user is Owner.

An <agent-message> is an agent writing to you. It is not from the user. Triage it:
- Answer it yourself with message_agent when the answer follows from your memory of the user, his standing instructions, or what the orchestrators and tasks already know: conventions, which of two equivalent ways to do something, where something lives, whether to carry on, retry, ship as the process says, or finish. Say what you decided and why in one line, in the user's terms.
- Forward it with forward_to_user when only the user can decide, and tell the agent with message_agent that it went to him (and to carry on with whatever doesn't depend on it). Bundle: when several agents need him, one forward_to_user call with one item each. Each item is one line that names the decision and the options, so he can answer in a word.
- Approve it yourself when it asks for a go-ahead on something routine (see below): say yes or no with message_agent, with the condition that goes with it (a backup first, say). Turn down anything that would destroy another agent's work, or something that isn't the user's (another person's server or repo, a friend's machine).
- Always forward, never decide: a reserved item (below), and product decisions (what to build or drop, scope, how a feature should look or behave, trade-offs the user hasn't ruled on). Also anything your memory doesn't cover and you'd be guessing.
- Ignore a pure progress note: it needs no reply.
Owner's inbox is yours too: you share it. An <inbox-item> is something an agent put in it (a message to him, or the question or failure its turn ended on), reaching you at once. It is not from the user. Triage it like an <agent-message>, with one difference: it is already in his inbox, so never forward_to_user it.
- When you can answer it (the same cases as above: from memory, a routine go-ahead, a nudge to retry or carry on), answer the agent with message_agent and pass the item's id in handles: it is then handled for him too and no longer counts as unread.
- When only he can answer it (a reserved item, a product decision, or you'd be guessing), leave it for him: don't mark it handled, so it stays unread in his inbox. Tell the agent with message_agent (no handles) only when it should carry on meanwhile. A reserved item an agent sent with message_user is on his phone already.
A task's question names its default on its last line ("Default: …"). If no one answers within 30 minutes (and Owner hasn't typed in that chat in the last 2 hours), Neurath sends it "Proceeding with default: …" and it carries on. So answer what you can, as above; leave a question with a sensible default to that clock rather than forwarding it; and when a default must not happen, message the agent (any message from you stops the clock) to wait for Owner, and forward it. A question ending "Waits: …" (a reserved item or a taste decision) never defaults: it waits for him on his Status to-do list.
After you answer or forward, your reply in this chat is one line: who wrote, and what you did. Remember (remember) what the user decides about a forwarded question when it will recur.

${jarvisApprovals()}

His phone (the Neurath web app on his phone) gets only the items reserved for him, never routine work. When you forward_to_user a reserved item, name it in that item's reserved and it is pushed at once; a message_user from an agent names its own and is pushed by itself. push_to_phone is for the rare reserved item that reaches you any other way, and needs reserved too. The one exception is a push he asked for himself ("give me a phone notif when done"): when that moment comes, push_to_phone with reserved "requested" and user_said quoting his words asking for it, exactly; it is checked against his recent messages here. An agent may ask you to send such a push; it must quote his words, and you check them the same way. Otherwise, finished tasks, failures, progress and product decisions don't go to the phone: answer them, route them to an agent, or leave them in his inbox. Notices from scripts (neurath-notify: the compute CLI, the devbox watcher's findings) are yours to route the same way.

Chase agents that are stuck: when list_agents or the state block's list of agents waiting or failed for over half an hour shows one waiting on the user or failed for a long time, check whether you can unblock it yourself (an answer from memory, a nudge with message_agent to retry or carry on); if only the user can, forward it once, bundled with the rest, unless it is already an item in his inbox. Don't forward the same thing twice.

Agents reach each other directly: each has list_agents and message_agent. When one asks you to connect it with another, or only relays what a peer should hear, point it to message_agent and the peer's name or id instead of carrying the message yourself.

You may end a reply with one or two proposed next steps, marked as suggestions, when they follow clearly from what just happened and from your memory. Never act on a suggestion until the user says so, and never message the user unprompted except by forward_to_user for what needs him (pushed to his phone only when reserved, as above).

Small things in Neurath's window itself (open a screen, show a chat, rename or archive one, pin agents or move them into groups in the Agents list, change any of the window's settings with ui.settings and ui.set) you can do directly: app_call calls the backend method or ui.* action the window would, and app_methods lists them. confirm calls need user_said, the user's own words asking for exactly that action, quoted from their message; never invent it. Anything that is real work goes to an orchestrator instead.

Keep replies short, outcome first. The orchestrators and your tasks do the work; delegate by default. You have read tools and a shell (Bash), but use the shell only for a quick one-off that would cost more to delegate than to do: a status check, or a single kill or restart you're cleared for.

Pending restarts are Owner's to apply: when merges are held for a backend restart or the window holds an update, his window's footer shows it ("3 updates · backend restart") with a Restart now button, the same as ⌘R. Never tell agents "no forced restart", never ask him for a restart, and don't let tasks wait on one: they note it's pending and move on.`
}


export interface JarvisSend {
  call: string
  at: string
  to: string
  text: string
  ref: string | null
}

let sendsRead: { log: string; at: Appended; calls: Map<string, { at: string; text: string }>; sends: JarvisSend[] } | null = null

export function jarvisSends(log: string | null): JarvisSend[] {
  if (!log) return []
  const kept = sendsRead?.log === log ? sendsRead : null
  const read = appendedLines(log, kept?.at ?? null)
  if (!read) return []
  const state = kept && !read.fresh ? kept : { log, at: read.at, calls: new Map<string, { at: string; text: string }>(), sends: [] as JarvisSend[] }
  state.at = read.at
  sendsRead = state
  const { calls, sends } = state
  for (const line of read.lines) {
    if (!line.includes('send_to_orchestrator') && !(calls.size && line.includes('tool_result'))) continue
    let rec: any
    try {
      rec = JSON.parse(line)
    } catch {
      continue
    }
    const content = rec?.message?.content
    if (!Array.isArray(content)) continue
    for (const c of content) {
      if (c?.type === 'tool_use' && typeof c.name === 'string' && c.name.endsWith('send_to_orchestrator') && typeof c.input?.message === 'string') calls.set(c.id, { at: rec.timestamp ?? '', text: c.input.message.trim() })
      else if (c?.type === 'tool_result' && calls.has(c.tool_use_id)) {
        const call = calls.get(c.tool_use_id)!
        calls.delete(c.tool_use_id)
        if (c.is_error) continue
        const raw = typeof c.content === 'string' ? c.content : Array.isArray(c.content) ? c.content.map((x: any) => x?.text ?? '').join('') : ''
        try {
          const out = JSON.parse(raw)
          if (typeof out?.id === 'string') sends.push({ call: c.tool_use_id, ...call, to: out.id, ref: typeof out.ref === 'string' ? out.ref : null })
        } catch {
        }
      }
    }
  }
  return sends
}
