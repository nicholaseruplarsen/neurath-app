import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseAsk } from '../shared/default-ask'
import type { InboxMessage } from '../shared/inbox'
import { ChatRegistry } from './chats'
import { postMessage } from './inbox'
import type { StateItem } from './live-state'
import { readTasks } from './tickets'

export type ChatEnd = { at: string; kind: 'failed' | 'empty' | 'asks'; last: string; posted?: string }

export const STALL_MS = 30 * 60_000
const file = (dir: string) => join(dir, 'chat-ends.json')

export function readEnds(dir: string): Record<string, ChatEnd> {
  try {
    return JSON.parse(readFileSync(file(dir), 'utf8')) as Record<string, ChatEnd>
  } catch {
    return {}
  }
}

function writeEnds(dir: string, ends: Record<string, ChatEnd>): void {
  const tmp = `${file(dir)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(ends, null, 1))
  renameSync(tmp, file(dir))
}

export function endKind(outcome: 'completed' | 'failed' | 'stopped', reply: string): ChatEnd['kind'] | null {
  if (outcome === 'stopped') return null
  if (outcome === 'failed') return 'failed'
  const t = reply.trim()
  if (!t) return 'empty'
  return parseAsk(t).asks ? 'asks' : null
}

export function recordEnd(dir: string, chat: string, outcome: 'completed' | 'failed' | 'stopped', reply: string, at = new Date().toISOString()): void {
  const ends = readEnds(dir)
  const kind = endKind(outcome, reply)
  if (!kind && !ends[chat]) return
  if (kind) ends[chat] = { at, kind, last: reply.trim().replace(/\s+/g, ' ').slice(-300) }
  else delete ends[chat]
  writeEnds(dir, ends)
}

const WHAT: Record<ChatEnd['kind'], string> = { failed: 'its turn failed', empty: 'its turn ended with no reply (a refused or failed tool call, most likely)', asks: 'waiting on Owner' }

export type Stall = { chat: string; name: string; end: ChatEnd }

export function stalledChats(dir: string, working: (chat: string) => boolean, now = Date.now()): Stall[] {
  const ends = readEnds(dir)
  if (!Object.keys(ends).length) return []
  const tasks = new Set(readTasks(dir).map((t) => t.id))
  const chats = new ChatRegistry(dir).read()
  const out: Stall[] = []
  for (const [chat, end] of Object.entries(ends)) {
    const c = chats.find((x) => x.id === chat)
    if (!c || c.archived || c.judge || c.scope === 'jarvis' || tasks.has(chat)) continue
    if (now - Date.parse(end.at) <= STALL_MS || working(chat)) continue
    out.push({ chat, name: c.agentName ?? c.title ?? chat.slice(0, 8), end })
  }
  return out
}

export function stallItems(dir: string, working: (chat: string) => boolean, now = Date.now()): StateItem[] {
  return stalledChats(dir, working, now).map((s) => ({
    id: s.chat,
    text: `${s.name} (standing chat): ${WHAT[s.end.kind]} since ${new Date(s.end.at).toLocaleString('sv-SE').slice(0, 16)}`,
    extra: `last: ${s.end.last.slice(-160) || '(nothing)'}`
  }))
}

export function postStalls(dir: string, working: (chat: string) => boolean, now = Date.now()): InboxMessage[] {
  const stalls = stalledChats(dir, working, now).filter((s) => s.end.kind !== 'asks' && !s.end.posted)
  if (!stalls.length) return []
  const ends = readEnds(dir)
  const posted: InboxMessage[] = []
  for (const s of stalls) {
    const mins = Math.round((now - Date.parse(s.end.at)) / 60_000)
    const text = `${s.name} has sat idle ${mins} min: ${WHAT[s.end.kind]}.${s.end.last ? ` Last: ${s.end.last.slice(-200)}` : ''}`
    posted.push(postMessage(dir, { from: s.chat, to: 'you', kind: 'failed', text }))
    if (ends[s.chat]) ends[s.chat].posted = new Date(now).toISOString()
  }
  writeEnds(dir, ends)
  return posted
}
