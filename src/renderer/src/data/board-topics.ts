import type { BoardPost, BoardTask, BoardView } from '../../../shared/board'
import type { CoordinatorProject } from '../../../shared/coordinator'
import { BOARD_CHANNEL_KEY, BOARD_FEED_MAX, BOARD_THREAD_KEY, activityOf } from './board'
import { updatePersistent } from './persist'
import { openAgent } from './home'

export const BOARD_TOPIC_KEY = 'board.topic'
export const BOARD_CHAT_KEY = 'board.chat'

export function pickServer(board: string): void {
  if (!board) return
  updatePersistent<string>(BOARD_CHANNEL_KEY, '', board)
  updatePersistent<string>(BOARD_THREAD_KEY, '', '')
  closeBoardChat()
}

export function pickTopic(topic: TopicKey): void {
  updatePersistent<string>(BOARD_TOPIC_KEY, 'general', topic)
  updatePersistent<string>(BOARD_THREAD_KEY, '', '')
  closeBoardChat()
}

export function chatFromBoard(id: string): void {
  updatePersistent<string>(BOARD_CHAT_KEY, '', id)
  openAgent(id)
}

export const closeBoardChat = () => updatePersistent<string>(BOARD_CHAT_KEY, '', '')

export type TopicKey = 'general' | 'needs-you' | 'in-progress' | 'to-do' | 'shipped'

export interface Topic {
  key: TopicKey
  about: string
}

export const TOPICS: Topic[] = [
  { key: 'general', about: 'Every ticket and post on this project’s boards' },
  { key: 'needs-you', about: 'Tickets waiting on you' },
  { key: 'in-progress', about: 'Tickets an agent has claimed or is working on' },
  { key: 'to-do', about: 'Open tickets nobody has claimed yet' },
  { key: 'shipped', about: 'Finished tickets' }
]

export const topicOf = (v: string): TopicKey => (TOPICS.some((t) => t.key === v) ? (v as TopicKey) : 'general')

export type TopicItem = { kind: 'thread'; at: string; board: string; task: BoardTask } | { kind: 'post'; at: string; board: string; post: BoardPost }

export const topicItemId = (i: TopicItem) => (i.kind === 'thread' ? `${i.board}/${i.task.id}` : `post:${i.post.id}`)

export function topicHas(topic: TopicKey, t: BoardTask): boolean {
  if (topic === 'general') return true
  if (topic === 'shipped') return t.column === 'done'
  if (topic === 'needs-you') return t.column === 'needs_you'
  if (topic === 'in-progress') return t.column !== 'done' && t.column !== 'needs_you' && (!!t.lease || t.column === 'doing')
  return t.column !== 'done' && t.column !== 'needs_you' && !t.lease && t.column !== 'doing'
}

export function topicFeed(views: BoardView[], topic: TopicKey): TopicItem[] {
  const items: TopicItem[] = []
  for (const v of views) {
    const board = v.channel.id
    for (const task of v.tasks) if (topicHas(topic, task)) items.push({ kind: 'thread', at: activityOf(task), board, task })
    if (topic === 'general') for (const post of v.posts) items.push({ kind: 'post', at: post.at, board, post })
  }
  return items.sort((a, b) => a.at.localeCompare(b.at)).slice(-BOARD_FEED_MAX)
}

export function topicCount(topic: TopicKey, channels: CoordinatorProject[]): number {
  if (topic === 'needs-you') return channels.reduce((n, c) => n + c.needsYou, 0)
  if (topic === 'in-progress') return channels.reduce((n, c) => n + c.running, 0)
  return 0
}

export function splitThread(v: string, fallback: string): { board: string; ticket: string } | null {
  if (!v) return null
  const at = v.lastIndexOf('/')
  return at > 0 ? { board: v.slice(0, at), ticket: v.slice(at + 1) } : fallback ? { board: fallback, ticket: v } : null
}
