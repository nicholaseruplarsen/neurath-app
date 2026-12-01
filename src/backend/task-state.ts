import { mkdirSync, renameSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import type { Task, TaskEvent, TaskPause, TaskState } from '../shared/coordinator'
import { logEvent } from './events'
import { readTasks, readTasksFresh, tasksFile } from './tickets'

const ALL: TaskState[] = ['running', 'waiting', 'needs_you', 'paused', 'failed', 'closed']
const OPEN = ALL.filter((s) => s !== 'closed')

const TABLE: Record<TaskEvent, { from: TaskState[]; leadsTo: TaskState[] }> = {
  send: { from: OPEN, leadsTo: ['running'] },
  pause: { from: OPEN, leadsTo: ['running', 'paused'] },
  reopen: { from: ['closed'], leadsTo: ['running'] },
  turn_started: { from: OPEN, leadsTo: ['running'] },
  turn_ended: { from: OPEN, leadsTo: ['waiting', 'needs_you', 'paused', 'failed'] },
  resume: { from: ['paused', 'running'], leadsTo: ['running'] },
  close: { from: ALL, leadsTo: ['closed'] }
}

export interface Move {
  event: TaskEvent
  to: TaskState
  cause: string
  actor: string
  pause?: TaskPause
}

export function refusal(from: TaskState, m: Pick<Move, 'event' | 'to'>): string | null {
  const row = TABLE[m.event]
  if (!row) return `no such event ${m.event}`
  if (!row.leadsTo.includes(m.to)) return `${m.event} doesn’t lead to ${m.to}`
  if (!row.from.includes(from)) return from === 'closed' ? 'the task is closed; only send_to_task reopens it' : `${m.event} can’t leave ${from}`
  return null
}

function log(t: Pick<Task, 'id' | 'state'>, m: Move, refused: string | null): void {
  logEvent('task', { task: t.id, event: m.event, from: t.state, to: m.to, cause: m.cause.slice(0, 200), actor: m.actor, ...(refused ? { refused } : {}) })
}

export function apply(t: Task, move: Move, last?: string | null): boolean {
  const m: Move = move.event === 'turn_ended' && t.pause && move.to !== 'failed' && t.state !== 'closed' ? { ...move, to: 'paused', cause: `${move.cause}; paused until the Mac wakes` } : move
  const no = refusal(t.state, m) ?? (m.event === 'resume' && !t.pause ? 'no pause to resume' : m.event === 'pause' && !m.pause ? 'a pause needs its reason' : null)
  if (no) {
    log(t, m, no)
    return false
  }
  const at = new Date().toISOString()
  const before = JSON.stringify([t.last, t.pause])
  if (last !== undefined) t.last = last ? last.slice(0, 600) : null
  if (m.event === 'pause') t.pause = m.pause
  else if (m.event === 'send' || m.event === 'reopen' || m.event === 'resume' || m.event === 'close' || (m.event === 'turn_started' && t.state === 'paused')) delete t.pause
  if (t.state === m.to) {
    t.updatedAt = at
    if (JSON.stringify([t.last, t.pause]) !== before) {
      if (m.event === 'pause' || m.event === 'resume') log(t, m, null)
      bump(t)
    }
    return true
  }
  log(t, m, null)
  t.log.push({ at, state: m.to, why: m.cause.slice(0, 300) })
  t.state = m.to
  t.updatedAt = at
  t.by = { event: m.event, actor: m.actor }
  bump(t)
  return true
}

export function bump(t: Task): void {
  t.version = (t.version ?? 0) + 1
}

export function transition(dir: string, id: string, m: Move, last?: string | null): Task | null {
  return changeTasks(dir, (tasks) => {
    const t = tasks.find((x) => x.id === id)
    if (!t) return null
    apply(t, m, last)
    return t
  })
}

export function stale(mine: Task | undefined, incoming: Task): string | null {
  if (!mine) return null
  if (JSON.stringify(mine) === JSON.stringify(incoming)) return 'the same'
  const reopened = (t: Task) => t.by?.event === 'reopen'
  if (mine.state === 'closed' && incoming.state !== 'closed' && !reopened(incoming)) return 'the task is closed here; only a reopen takes it out'
  if (incoming.state === 'closed' && mine.state !== 'closed' && !reopened(mine)) return null
  const ahead = incoming.version !== undefined && mine.version !== undefined ? incoming.version > mine.version || (incoming.version === mine.version && incoming.updatedAt > mine.updatedAt) : incoming.updatedAt > mine.updatedAt
  return ahead ? null : `an older copy (v${incoming.version ?? '-'} ${incoming.updatedAt}) than this side’s (v${mine.version ?? '-'} ${mine.updatedAt})`
}

export const newer = (mine: Task | undefined, incoming: Task): boolean => stale(mine, incoming) === null

export function upsertTasks(dir: string, incoming: Task[], actor = 'relay'): string[] {
  const valid = incoming.filter((t) => typeof t?.id === 'string' && typeof t.state === 'string')
  const pick = (tasks: Task[]) => {
    const mine = new Map(tasks.map((t) => [t.id, t]))
    return valid.filter((t) => {
      const m = mine.get(t.id)
      const no = stale(m, t)
      if (!no) return true
      if (m && m.state !== t.state) logEvent('task', { task: t.id, event: 'relay', from: m.state, to: t.state, cause: 'the other backend’s copy', actor, refused: no })
      return false
    })
  }
  if (!pick(readTasks(dir)).length) return []
  return changeTasks(dir, (tasks) => {
    const mine = new Map(tasks.map((t, i) => [t.id, i]))
    return valid
      .filter((t) => newer(tasks[mine.get(t.id) ?? -1], t))
      .map((t) => {
        const i = mine.get(t.id)
        const was = i === undefined ? null : tasks[i].state
        if (was !== t.state) logEvent('task', { task: t.id, event: 'relay', from: was, to: t.state, cause: `the other backend’s copy (v${t.version ?? '-'})`, actor })
        if (i === undefined) tasks.push(t)
        else tasks[i] = t
        return t.id
      })
  })
}

export const upsertTask = (dir: string, t: Task, actor = 'relay'): boolean => upsertTasks(dir, [t], actor).length > 0

function writeJson(file: string, value: unknown): void {
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2))
  renameSync(tmp, file)
}

const TASKS_LOCK_STALE_MS = 5000

export function changeTasks<T>(dir: string, fn: (tasks: Task[]) => T): T {
  const lock = `${tasksFile(dir)}.lock`
  for (let i = 0; ; i++) {
    try {
      mkdirSync(lock)
      break
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      try {
        if (Date.now() - statSync(lock).mtimeMs > TASKS_LOCK_STALE_MS) rmdirSync(lock)
      } catch {
      }
      if (i > 1000) throw new Error('The task list’s lock is stuck; try again')
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
    }
  }
  try {
    const tasks = readTasksFresh(dir)
    const out = fn(tasks)
    writeJson(tasksFile(dir), { tasks })
    return out
  } finally {
    try {
      rmdirSync(lock)
    } catch {
    }
  }
}
