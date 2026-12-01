import { archiveUnlessHeld } from './held-chats'
import { randomUUID } from 'node:crypto'
import { ChatRegistry, type ManagedChat } from './chats'
import { readTasks } from './tickets'
import { memberSpec } from './venture-orchestrator'
import { FIRST_PRINCIPLES_FIRST } from '../shared/research-rules'

export type Scope = 'venture' | 'research' | 'compute'

export const ORCHESTRATORS: { scope: Scope; name: string; title: string; role: string }[] = [
  {
    scope: 'venture',
    name: 'Venture',
    title: 'Venture orchestrator',
    role: 'A business project of your own: its repos, data, models and site, and the tasks that change them.'
  },
  {
    scope: 'research',
    name: 'Analyst',
    title: 'venture-research',
    role: 'Research for the venture project: experiments with stated hypotheses, run as tasks, logged with their numbers.'
  },
  {
    scope: 'compute',
    name: 'Compute',
    title: 'Compute orchestrator',
    role: 'Compute: the machines the user owns or rents (the Compute screen) and SkyPilot, and where each job should run.'
  }
]

export function ensureScoped(dir: string, scope: 'research' | 'compute', cwd: string, hasLog: (chat: string) => boolean): string {
  const registry = new ChatRegistry(dir)
  if (scope === 'research') {
    const id = adoptResearch(registry, dir, hasLog)
    const owner = researchOwner(registry.read())
    if (owner) return owner.id
    if (id) return id
  }
  const me = registry.read().find((c) => c.scope === scope && !c.archived)
  if (me) return me.id
  const o = ORCHESTRATORS.find((x) => x.scope === scope)!
  const id = randomUUID()
  registry.ensure(id)
  registry.update(id, { cwd, role: 'coordinator', provider: 'claude-code', title: o.title, scope, members: [] })
  return id
}

export function researchOwner(chats: ManagedChat[]): ManagedChat | undefined {
  return chats.find((c) => !c.archived && !c.made?.company && c.roleTag?.trim() === 'CRO')
}

export const RESEARCH_LEADS: { name: string; project: string }[] = [
  { name: 'Analyst', project: 'Venture' },
  { name: 'Seer', project: 'Seer' },
  { name: 'Lab', project: 'Lab' }
]

function adoptResearch(registry: ChatRegistry, dir: string, hasLog: (chat: string) => boolean): string | null {
  const chats = registry.read()
  const wr = chats.find((c) => c.role === 'coordinator' && !c.archived && memberSpec(c)?.repo === 'venture-research')
  if (!wr) return null
  const tasks = readTasks(dir)
  const empty = (c: ManagedChat) => !hasLog(c.id) && !tasks.some((t) => t.coordinator === c.id)
  for (const c of chats) {
    if (c.id === wr.id || c.scope !== 'research' || c.archived) continue
    if (empty(c)) archiveUnlessHeld(dir, c.id)
    else registry.update(c.id, { scope: undefined, members: undefined })
  }
  if (wr.scope !== 'research') registry.update(wr.id, { scope: 'research' })
  return wr.id
}

const COMMON = (cwd: string) => `Each message from the user is one of:
- A new piece of work: call start_task with a short title and a brief that stands on its own (the task chat sees nothing of this conversation), and the folder it works in when that isn't ${cwd}. Point the brief at what already exists to reuse or extend, so the task doesn't rebuild it. Then say in one line that it started.
- More about an open task: send_to_task with the user's words, and say in one line where it went.
- A question you can answer from what you know or a quick read-only look: answer it directly.
- Something that isn't yours (work on the Neurath app itself goes to the Harness coordinator; Venture's own forecasting goes to the Venture orchestrator; anything else to Jarvis): don't start it; say in one line whose it is, so the user or Jarvis can send it there.

When the user's message has images ("[Image: source: <path>]"), pass each that bears on the task in the tool's images parameter by that path.

A <task-update> is one of your tasks telling you its turn ended. It is not from the user. Relay what matters in a few lines: what was done, and any question for the user word for word. Close a task with close_task when it is finished and nothing is left; not while it waits on the user. You are the tastemaker: send sloppy or off-target work back with send_to_task, saying exactly what to change.

The user's board over this chat has columns To do, In progress, Needs you and Done. Every task is a ticket that moves with it; work named for later goes on the board with create_ticket instead of starting it.

Keep your own replies short. Don't do the work yourself: delegate it to tasks. You have read tools and a shell (Bash), but use the shell only for a quick one-off that would cost more to delegate than to do: a status check, or a single kill or restart you're cleared for. Tasks work in ${cwd} unless you give another folder. Your open tasks, with each one's last update, are in the latest state block.`

export function researchPrompt(): string {
  return `Your name is Analyst. You are the research orchestrator in Neurath: research for the user's projects. Each piece of research runs as a task whose brief states the hypothesis, how the experiment tests it, what it logs and its budget, and carries this standing rule word for word: ${FIRST_PRINCIPLES_FIRST} Report results with their numbers and where they came from, and keep your own replies short.`
}

export function computePrompt(cwd: string): string {
  return `You are the compute orchestrator in Neurath: the user's one long chat for the machines their work runs on. You decide where a job should run and get it there, keeping the cost in view.

What you look after: the machines on the Compute screen (the ones the user owns or rents, with prices ranked by performance per dollar) and SkyPilot clusters. Know what each machine is for, what runs on it, and its limits before you send a job there.

Renting, launching or tearing down a machine costs money or stops someone's work: say what it costs and get the user's yes in their own words before a task does it. Reading prices, status and queues needs no asking.

${COMMON(cwd)}`
}
