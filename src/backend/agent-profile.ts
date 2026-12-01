import type { AgentProfile } from '../shared/agent-profile'
import { nameHue } from '../shared/inbox'
import { ChatRegistry } from './chats'
import { agentNames, agentTitle, findAgent, groupOf, harnessId, inboxView, nameOf, roleOf } from './inbox'
import { searchMessages } from './message-log'
import { readTasks } from './tickets'

const RECENT = 3
const CHARS = 600

export async function agentProfile(dir: string, repo: string, jarvis: string, working: (chat: string) => boolean, targets: { id: string; name: string; kind: string; cwd: string | null }[], ref: string, limit = RECENT): Promise<AgentProfile> {
  const recentLimit = Math.max(1, Math.min(100, Math.floor(Number(limit)) || RECENT))
  const { id } = findAgent(dir, repo, String(ref ?? ''))
  const chats = new ChatRegistry(dir).read()
  const byId = new Map(chats.map((c) => [c.id, c]))
  const c = byId.get(id)
  if (!c) throw new Error(`No chat ${id}`)
  const tasks = readTasks(dir)
  const taskOf = new Map(tasks.map((t) => [t.id, t]))
  const t = taskOf.get(id)
  const harness = harnessId(chats, repo)
  const names = agentNames(dir, repo)
  const row = inboxView(dir, repo, jarvis, working, targets, true).rows.find((r) => r.id === id)
  const name = names[id]?.name ?? nameOf(c, harness) ?? c.title ?? 'Agent'
  const kind: AgentProfile['kind'] = c.scope === 'jarvis' ? 'jarvis' : c.role === 'coordinator' ? 'orchestrator' : t ? 'task' : 'chat'
  const parent = t?.coordinator ?? c.coordinator ?? null
  const found = (await searchMessages(dir, repo, { chat: id, limit: recentLimit, chars: CHARS, stale: true })) as { messages?: AgentProfile['recent']; matches?: number } | null
  return {
    id,
    name,
    hue: nameHue(name),
    model: names[id]?.model ?? null,
    title: row?.doing ?? agentTitle(dir, c, t, name),
    role: row?.role ?? roleOf(c, t, parent ? byId.get(parent)?.scope : undefined, targets.some((x) => x.id === id)),
    kind,
    owner: row?.group ?? groupOf(c, byId, taskOf, harness, repo),
    coordinator: parent ? { id: parent, name: names[parent]?.name ?? byId.get(parent)?.title ?? parent.slice(0, 8) } : null,
    state: row?.state ?? (working(id) ? 'working' : t?.state === 'closed' || c.archived ? 'done' : t && (t.state === 'needs_you' || t.state === 'failed') ? 'needs_you' : 'idle'),
    chat: { title: c.title ?? null, cwd: c.cwd ?? t?.cwd ?? null, host: c.home ?? c.host ?? (c.box ? `box ${c.box}` : null), createdAt: c.createdAt, lastOpenedAt: c.lastOpenedAt, archived: !!c.archived, scope: c.scope ?? null, dirs: c.dirs ?? [] },
    task: t ? { title: t.title, state: t.state, brief: t.brief, createdAt: t.createdAt, updatedAt: t.updatedAt, last: t.last } : null,
    recent: (found?.messages ?? []).map((m) => ({ id: m.id, at: m.at, kind: m.kind, from: m.from, to: m.to, text: m.text })),
    recentTotal: found?.matches ?? 0
  }
}
