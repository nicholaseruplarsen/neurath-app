import type { Task } from '../shared/coordinator'
import { ChatRegistry, type ManagedChat } from './chats'
import { mergedPrOf } from './task-rollover'
import { readTasks } from './tickets'

export const MERGED_IDLE_BEFORE_ARCHIVE_MS = 15 * 60_000

export interface FinishedWorker {
  id: string
  name: string | null
  title: string
  why: string
}

export function finishedWorkers(dir: string, working: (id: string) => boolean, now = Date.now()): FinishedWorker[] {
  const chats = new ChatRegistry(dir).read()
  const tasks = new Map(readTasks(dir).map((t) => [t.id, t]))
  const standing = new Set(chats.filter((c) => c.role === 'coordinator' && c.scope !== 'jarvis').flatMap((c) => c.members ?? []))
  const out: FinishedWorker[] = []
  for (const c of chats) {
    const t = tasks.get(c.id)
    if (!t || !isWorker(c, t) || standing.has(c.id) || c.archived || c.keepOpen || working(c.id)) continue
    const why = finished(dir, t, now)
    if (why) out.push({ id: c.id, name: c.agentName ?? null, title: t.title, why })
  }
  return out
}

const isWorker = (c: ManagedChat, t: Task) => !c.role && !c.scope && !c.judge && !!t.coordinator

function finished(dir: string, t: Task, now: number): string | null {
  if (t.state === 'closed') return 'task closed'
  if (t.state !== 'waiting') return null
  if (now - Date.parse(t.updatedAt) < MERGED_IDLE_BEFORE_ARCHIVE_MS) return null
  const pr = mergedPrOf(dir, t)
  return pr && (!pr.at || pr.at <= t.updatedAt) ? `#${pr.number} merged` : null
}
