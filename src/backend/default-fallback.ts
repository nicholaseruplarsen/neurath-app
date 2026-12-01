import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { DEFAULT_AFTER_MS, TYPED_QUIET_MS } from '../shared/default-ask'
import type { Task } from '../shared/coordinator'
import { enqueue, sessionLog, type AgentConfig } from './agent'
import { homeOf } from './relay'
import { readTasks } from './tickets'
import { apply, changeTasks } from './task-state'
import { markHandled, readMessages } from './inbox'
import { signLine } from './signing'
import { logEvent } from './events'

const TAIL_BYTES = 512 * 1024

export const typedText = (s: string) => !/^\s*<(?!pasted_content)[a-z][a-z_-]*[\s>]/.test(s) && !/^\s*(```\s*)?Neurath switched this turn/.test(s) && !/^\s*(Stop hook feedback|\[Request interrupted|Caveat:)/.test(s)

export function typedSince(chat: string, since: number): boolean {
  const log = sessionLog(chat)
  if (!log) return false
  let text: string
  try {
    const size = statSync(log).size
    const start = Math.max(0, size - TAIL_BYTES)
    const fd = openSync(log, 'r')
    try {
      const buf = Buffer.alloc(size - start)
      readSync(fd, buf, 0, buf.length, start)
      text = buf.toString('utf8')
    } finally {
      closeSync(fd)
    }
  } catch {
    return false
  }
  for (const line of text.split('\n').reverse()) {
    if (!line.includes('"user"')) continue
    let rec: { type?: string; isMeta?: boolean; timestamp?: string; message?: { role?: string; content?: unknown } }
    try {
      rec = JSON.parse(line)
    } catch {
      continue
    }
    if (rec.type !== 'user' || rec.isMeta || rec.message?.role !== 'user') continue
    const at = Date.parse(rec.timestamp ?? '')
    if (!(at >= since)) return false
    const c = rec.message.content
    const parts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text as string) : []
    if (parts.some(typedText)) return true
  }
  return false
}

const fallbackText = (d: string) =>
  `<default-fallback>\n${signLine('Neurath')} Proceeding with default: ${d}\n\nNeither Jarvis nor Owner answered your question within 30 minutes, so carry on with that default now, and finish the task. If an answer arrives later, it wins: adjust then.\n</default-fallback>`

export function dueForDefault(t: Task, now: number): boolean {
  return t.state === 'needs_you' && !!t.ask?.default && !t.ask.waits && !t.ask.fired && now - Date.parse(t.ask.at) >= DEFAULT_AFTER_MS
}

export function sweepDefaults(config: AgentConfig, now = Date.now()): string[] {
  const fired: string[] = []
  for (const t of readTasks(config.dir)) {
    if (!dueForDefault(t, now) || homeOf(config.dir, t.id) || !sessionLog(t.id)) continue
    if (typedSince(t.id, now - TYPED_QUIET_MS)) continue
    const at = t.ask!.at
    const claimed = changeTasks(config.dir, (tasks) => {
      const x = tasks.find((y) => y.id === t.id)
      if (!x || !dueForDefault(x, now) || x.ask!.at !== at) return null
      x.ask = { ...x.ask!, fired: new Date(now).toISOString() }
      apply(x, { event: 'send', to: 'running', cause: `Proceeding with its default after 30 min without an answer: ${x.ask.default}`, actor: 'backend:default' })
      return x.ask.default!
    })
    if (!claimed) continue
    enqueue(config, t.id, fallbackText(claimed))
    const asked = readMessages(config.dir).filter((m) => m.from === t.id && m.to === 'you' && m.kind === 'question' && m.at >= at).map((m) => m.id)
    if (asked.length) markHandled(config.dir, asked)
    logEvent('task.default', { task: t.id, default: claimed, askedAt: at })
    fired.push(t.id)
  }
  return fired
}
