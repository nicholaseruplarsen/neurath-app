import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hasCard, isClosed, settleClosed, type CardInfo, type ClosedCards } from '../shared/cards'
import type { SessionSummary } from '../shared/sessions'
import type { ChatSummary } from '../shared/agent'
import type { ResourcesView } from '../shared/resources'
import type { Task } from '../shared/coordinator'

const file = (dir: string) => join(dir, 'dismissed-cards.json')

export function readDismissed(dir: string): ClosedCards {
  try {
    return (JSON.parse(readFileSync(file(dir), 'utf8')) as { cards: ClosedCards }).cards ?? {}
  } catch {
    return {}
  }
}

function write(dir: string, cards: ClosedCards): void {
  writeFileSync(`${file(dir)}.tmp`, JSON.stringify({ cards }, null, 2))
  renameSync(`${file(dir)}.tmp`, file(dir))
}

export function recordDismissed(dir: string, ids: { id: string; updatedAt?: string }[]): void {
  if (!ids.length) return
  const cards = readDismissed(dir)
  const now = new Date().toISOString()
  for (const { id, updatedAt } of ids) cards[id] = { at: updatedAt && updatedAt > now ? updatedAt : now, settling: true }
  write(dir, cards)
}

export function settledDismissed(dir: string, sessions: SessionSummary[]): ClosedCards {
  const cards = readDismissed(dir)
  const settled = settleClosed(cards, sessions, Date.now())
  if (settled !== cards) write(dir, settled)
  return settled
}

const BUSY_MS = 45_000

export const managedChat = (id: string, chats: ChatSummary[]) => chats.find((c) => (c.provider ?? 'claude-code') === 'claude-code' && (c.id === id || c.transcriptId === id))

export function listCards(dir: string, sessions: SessionSummary[], chats: ChatSummary[], resources: ResourcesView | null, tasks: Task[]): CardInfo[] {
  const now = Date.now()
  const closed = settledDismissed(dir, sessions)
  return sessions
    .filter((s) => hasCard(s, now) && !isClosed(closed, s))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((s) => {
      const managed = managedChat(s.id, chats)
      const load = resources?.sessions.find((l) => l.id === s.id) ?? null
      const task = tasks.find((t) => t.id === (managed?.id ?? s.id)) ?? null
      const idle = now - Date.parse(s.updatedAt)
      const state = managed?.running || idle < BUSY_MS ? 'working' : task && (task.state === 'needs_you' || task.state === 'failed') ? 'needs_you' : load ? 'idle' : 'finished'
      return {
        id: s.id,
        title: s.title,
        cwd: s.cwd ?? null,
        ...(s.box ? { box: s.box } : {}),
        updatedAt: s.updatedAt,
        idleMin: Math.floor(idle / 60_000),
        state,
        process: !!load,
        cpu: Math.round(load?.cpu ?? 0),
        owner: managed ? 'neurath' : 'outside',
        task: task && { id: task.id.slice(0, 8), state: task.state, coordinator: task.coordinator.slice(0, 8) }
      } satisfies CardInfo
    })
}

export async function dismissCards(
  cards: CardInfo[],
  ids: string[],
  stop: boolean,
  close: (id: string, stop: boolean) => Promise<unknown>
): Promise<{ id: string; title?: string; done: boolean; why?: string }[]> {
  const out: { id: string; title?: string; done: boolean; why?: string }[] = []
  for (const ref of ids) {
    const r = ref.trim()
    const matches = r.length >= 8 ? cards.filter((c) => c.id === r || c.id.startsWith(r)) : []
    if (matches.length !== 1) {
      out.push({ id: r, done: false, why: matches.length ? 'More than one card starts with that; give more of its id' : 'No card with that id is showing (list_cards lists them)' })
      continue
    }
    const c = matches[0]
    if (c.state === 'working' && c.owner === 'outside') {
      out.push({ id: c.id, title: c.title, done: false, why: 'It is working and Neurath didn’t start it, so Neurath won’t stop it' })
      continue
    }
    if (c.state === 'working' && !stop) {
      out.push({ id: c.id, title: c.title, done: false, why: 'It is working; pass stop: true (with the user’s go-ahead) to stop it first' })
      continue
    }
    try {
      await close(c.id, stop && c.state === 'working')
      out.push({ id: c.id, title: c.title, done: true })
    } catch (e) {
      out.push({ id: c.id, title: c.title, done: false, why: (e as Error).message })
    }
  }
  return out
}
