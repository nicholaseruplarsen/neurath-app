import { useEffect, useRef } from 'react'
import type { BoardHolder, BoardPost, BoardTask, BoardThreadView, BoardView } from '../../../shared/board'
import type { InboxRow } from '../../../shared/inbox'
import { backendPoll, polledLast, prefetch, seedPolled, usePolled, warm, type Polled } from './polled'
import { BOARD_SWITCH_WAIT_MS, boardNeedsWarm } from './board-switch'
import { threadKey, threadSeed, viewsSeed } from '../../../shared/board-thread'

export { BOARD_CHANNEL_KEY, BOARD_KEEP_WARM_MS, SIDEBAR_VIEW_KEY, boardChannel, switchesToBoard } from './board-switch'
export const BOARD_SHORTCUT = '⇧⌘B'
export const BOARD_THREAD_KEY = 'board.thread'
export const BOARD_FEED_MAX = 80
export type SidebarView = 'agents' | 'board'

export function useBoardShortcut(toggle: () => void): void {
  const ref = useRef(toggle)
  ref.current = toggle
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey || e.key.toLowerCase() !== 'b') return
      e.preventDefault()
      ref.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

export function useBoard(channel: string): Polled<BoardView> {
  return usePolled<BoardView>(`board.view:${channel}`, backendPoll<BoardView>('board.view', channel), 4000)
}

export function useBoardViews(boards: string[]): Polled<BoardView[]> {
  const key = `board.views:${boards.join(',')}`
  const seed = viewsSeed(boards, (b) => polledLast<BoardView>(`board.view:${b}`))
  if (seed) seedPolled(key, seed)
  return usePolled<BoardView[]>(key, () => Promise.all(boards.map((b) => warm(`board.view:${b}`, backendPoll<BoardView>('board.view', b)).then((v) => v ?? Promise.reject(new Error(`board ${b} didn’t answer`))))), 4000)
}

export function warmBoards(channels: readonly string[]): void {
  for (const c of channels) if (c) prefetch(`board.view:${c}`, backendPoll<BoardView>('board.view', c))
}

const warmedAt = new Map<string, number>()

export function keepBoardWarm(channel: string): Promise<unknown> {
  const key = `board.view:${channel}`
  if (!boardNeedsWarm(channel, polledLast(key) === undefined ? Infinity : Date.now() - (warmedAt.get(key) ?? 0))) return Promise.resolve()
  warmedAt.set(key, Date.now())
  return warm(key, backendPoll<BoardView>('board.view', channel))
}

export function warmBeforeSwitch(channel: string, waitMs = BOARD_SWITCH_WAIT_MS): Promise<unknown> {
  if (!channel || polledLast(`board.view:${channel}`) !== undefined) return Promise.resolve()
  return Promise.race([keepBoardWarm(channel), new Promise((r) => setTimeout(r, waitMs))])
}

export function useBoardThread(channel: string, ticket: string): Polled<BoardThreadView> {
  return usePolled<BoardThreadView>(threadKey(channel, ticket), backendPoll<BoardThreadView>('board.thread', channel, ticket), 3000)
}

export function warmThread(channel: string, task: BoardTask): void {
  const key = threadKey(channel, task.id)
  seedPolled(key, threadSeed(task))
  prefetchFresh(key, backendPoll<BoardThreadView>('board.thread', channel, task.id))
}

const threadWarmedAt = new Map<string, number>()
function prefetchFresh(key: string, load: () => Promise<BoardThreadView>): void {
  if (Date.now() - (threadWarmedAt.get(key) ?? 0) < BOARD_THREAD_WARM_MS) return
  threadWarmedAt.set(key, Date.now())
  void warm(key, load)
}
export const BOARD_THREAD_WARM_MS = 5_000

export const boardAct = (channel: string, action: string, args: Record<string, unknown>) => window.neurath.call('board.act', channel, action, args)

export const channelSlug = (name: string | null | undefined) => (name ?? 'board').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'board'

export function leaseLeft(until: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((Date.parse(until) - now) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.round(s / 60)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? `${m % 60}m` : ''}`
}

export type ChipTone = 'live' | 'ok' | 'wait' | 'warn' | 'done' | 'plain'

export interface LabelChip {
  key: string
  value: string | null
  tone: ChipTone
}

export function stateOf(t: BoardTask): LabelChip {
  if (t.column === 'done') return { key: 'state', value: 'done', tone: 'done' }
  if (t.column === 'needs_you') return { key: 'state', value: 'needs-you', tone: 'warn' }
  if (t.lease || t.column === 'doing') return { key: 'state', value: 'claimed', tone: 'live' }
  if (t.openBlockers.length) return { key: 'state', value: 'blocked', tone: 'wait' }
  return { key: 'state', value: 'ready', tone: 'ok' }
}

export function chipsOf(t: BoardTask, now = Date.now()): LabelChip[] {
  const chips = [stateOf(t)]
  if (t.lease) chips.push({ key: 'lease', value: leaseLeft(t.lease.until, now), tone: 'plain' })
  if (t.openBlockers.length) chips.push({ key: 'after', value: t.openBlockers.join(','), tone: 'wait' })
  if (t.pr) chips.push({ key: 'pr', value: `#${t.pr.number}`, tone: 'plain' })
  for (const l of t.labels) {
    if (l.toLowerCase() === 'pr' && t.pr) continue
    const at = l.indexOf('=')
    chips.push(at > 0 ? { key: l.slice(0, at), value: l.slice(at + 1), tone: 'plain' } : { key: l, value: null, tone: 'plain' })
  }
  return chips
}

export const chipText = (c: LabelChip) => (c.value === null ? c.key : `${c.key}=${c.value}`)

export const activityOf = (t: BoardTask) => (t.lastPost && t.lastPost.at > t.updatedAt ? t.lastPost.at : t.updatedAt)

export type FeedItem = { kind: 'thread'; at: string; task: BoardTask } | { kind: 'post'; at: string; post: BoardPost }

export function feedOf(view: BoardView): FeedItem[] {
  const items: FeedItem[] = [...view.tasks.map((task) => ({ kind: 'thread' as const, at: activityOf(task), task })), ...view.posts.map((post) => ({ kind: 'post' as const, at: post.at, post }))]
  return items.sort((a, b) => a.at.localeCompare(b.at)).slice(-BOARD_FEED_MAX)
}

export const itemId = (i: FeedItem) => (i.kind === 'thread' ? i.task.id : `post:${i.post.id}`)

export function actorOf(t: BoardTask): BoardHolder | null {
  return t.lease?.holder ?? t.assignee ?? null
}

export function actorName(h: BoardHolder | null, chat: string | null, rows: InboxRow[]): { name: string; via: string | null } {
  const row = rows.find((r) => r.id === (h?.id ?? chat))
  const name = row?.name ?? h?.name ?? h?.id ?? 'Unclaimed'
  const owner = row?.owner ? rows.find((r) => r.id === row.owner)?.name : null
  const via = owner ?? (h && h.harness !== 'claude' && h.harness !== 'you' ? h.harness : null)
  return { name, via: via && via !== name ? via : null }
}
