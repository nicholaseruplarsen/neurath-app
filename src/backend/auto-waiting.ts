import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { readNotes, writeNotes } from './agent-notes'
import { sessionLog } from './agent'
import { ChatRegistry } from './chats'
import { typedText } from './default-fallback'
import { homeOf } from './relay'
import { readTasks } from './tickets'
import { addAsk, answeredAsks, asksOwner, dropAsks } from '../shared/waiting-ask'


const BY = 'Neurath'
const TAIL_BYTES = 768 * 1024
const BACKFILL_DAYS = 14

const waitingOf = (dir: string, chat: string) => readNotes(dir, chat).sections.waiting?.text ?? ''

function save(dir: string, chat: string, before: string, after: string | null): boolean {
  if (after === null || after === before) return false
  writeNotes(dir, chat, 'waiting', after, BY)
  return true
}

export function clearAnswered(dir: string, chat: string, typed: string, at = new Date().toISOString()): void {
  try {
    const md = waitingOf(dir, chat)
    if (!md.includes('_(asked ')) return
    const latest = Date.parse(lastTurn(chat)?.at ?? '') || 0
    save(dir, chat, md, answeredAsks(md, typed, latest))
  } catch (e) {
    console.log(`${at} waiting: clearing ${chat.slice(0, 8)} failed: ${(e as Error).message}`)
  }
}

export function noteAsked(dir: string, chat: string, reply: string, o: { task: boolean; answeredAgents: boolean; at?: string }): string | null {
  const at = o.at ?? new Date().toISOString()
  try {
    const task = o.task ? readTasks(dir).find((t) => t.id === chat) : undefined
    if (task?.state === 'closed') return null
    const md = waitingOf(dir, chat)
    let next = (o.task ? dropAsks(md, at) : null) ?? md
    const q = asksOwner(reply, o)
    if (q) next = addAsk(next, q, at) ?? next
    if (save(dir, chat, md, next) && q) {
      console.log(`${at} waiting: ${chat.slice(0, 8)} asked Owner: ${JSON.stringify(q.slice(0, 80))}`)
      return q
    }
  } catch (e) {
    console.log(`${at} waiting: ${chat.slice(0, 8)} failed: ${(e as Error).message}`)
  }
  return null
}

type Turn = { reply: string; at: string; input: string }
const RECENT_MS = 24 * 3_600_000

function tail(file: string): string {
  const size = statSync(file).size
  const start = Math.max(0, size - TAIL_BYTES)
  const fd = openSync(file, 'r')
  try {
    const buf = Buffer.alloc(size - start)
    readSync(fd, buf, 0, buf.length, start)
    return buf.toString('utf8')
  } finally {
    closeSync(fd)
  }
}

const textOf = (c: unknown): string =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text as string).join('\n') : ''

type Typed = { text: string; at: number }

export function lastTurn(chat: string): Turn | null {
  return transcript(chat).replies.at(-1) ?? null
}

function transcript(chat: string): { replies: Turn[]; typed: Typed[] } {
  const replies: Turn[] = []
  const typed: Typed[] = []
  const log = sessionLog(chat)
  if (!log) return { replies, typed }
  let raw: string
  try {
    raw = tail(log)
  } catch {
    return { replies, typed }
  }
  let reply: Turn | null = null
  let input = ''
  for (const line of raw.split('\n')) {
    if (!line.includes('"message"')) continue
    let rec: { type?: string; isMeta?: boolean; isSidechain?: boolean; timestamp?: string; message?: { role?: string; content?: unknown } }
    try {
      rec = JSON.parse(line)
    } catch {
      continue
    }
    if (rec.isMeta || rec.isSidechain) continue
    const text = textOf(rec.message?.content).trim()
    if (!text) continue
    if (rec.type === 'user' && rec.message?.role === 'user') {
      if (reply) replies.push(reply)
      reply = null
      input = text
      if (typedText(text)) typed.push({ text, at: Date.parse(rec.timestamp ?? '') || 0 })
    } else if (rec.type === 'assistant') reply = { reply: text, at: rec.timestamp ?? '', input }
  }
  if (reply) replies.push(reply)
  return { replies, typed }
}

function answered(q: string, asked: string, replies: Turn[], typed: Typed[]): boolean {
  const at = Date.parse(asked)
  const md = `- **Asked:** ${q} _(asked ${asked})_`
  return typed.some((t) => {
    if (t.at <= at) return false
    const latest = replies.filter((r) => Date.parse(r.at) < t.at).at(-1)
    return answeredAsks(md, t.text, latest ? Date.parse(latest.at) : 0) !== null
  })
}

const FROM_AGENT = /^\s*<(agent-message|from-(?!neurath)[a-z-]+|chat-update|message)\b/

export function backfillWaiting(dir: string, now = Date.now()): { chat: string; title: string; question: string; at: string }[] {
  const tasks = new Map(readTasks(dir).map((t) => [t.id, t]))
  const out: { chat: string; title: string; question: string; at: string }[] = []
  for (const c of new ChatRegistry(dir).read()) {
    if (c.archived || homeOf(dir, c.id)) continue
    const task = tasks.get(c.id)
    if (task && task.state !== 'needs_you') continue
    const { replies, typed } = transcript(c.id)
    const last = replies.at(-1)
    if (!last?.at || now - Date.parse(last.at) > BACKFILL_DAYS * 86_400_000) continue
    const recent = task ? [last] : replies.filter((r) => r === last || now - Date.parse(r.at) <= RECENT_MS)
    for (const turn of recent) {
      const at = new Date(Date.parse(turn.at)).toISOString()
      const o = { task: !!task, answeredAgents: FROM_AGENT.test(turn.input), at }
      const q = asksOwner(turn.reply, o)
      if (!q || answered(q, at, replies, typed)) continue
      noteAsked(dir, c.id, turn.reply, o)
      out.push({ chat: c.id, title: c.title ?? c.agentName ?? c.id.slice(0, 8), question: q, at })
    }
  }
  return out
}
