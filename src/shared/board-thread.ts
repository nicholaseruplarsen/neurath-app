import type { BoardPost, BoardSchedule, BoardTask, BoardThreadView } from './board'

export const THREAD_POSTS_MAX = 300

export function threadOf(tasks: readonly BoardTask[], posts: readonly BoardPost[], schedules: readonly BoardSchedule[], channel: string, id: string): BoardThreadView {
  return {
    task: tasks.find((x) => x.id === id) ?? null,
    posts: posts.filter((p) => p.channel === channel && p.thread === id).slice(-THREAD_POSTS_MAX),
    schedules: schedules.filter((s) => s.channel === channel && s.thread === id && !s.firedAt)
  }
}

export const threadSeed = (task: BoardTask): BoardThreadView => ({ task, posts: task.lastPost ? [task.lastPost] : [], schedules: [] })

export const threadKey = (channel: string, ticket: string) => `board.thread:${channel}:${ticket}`

export function viewsSeed<T>(boards: readonly string[], cached: (board: string) => T | undefined): T[] | undefined {
  const out: T[] = []
  for (const b of boards) {
    const v = cached(b)
    if (v === undefined) return undefined
    out.push(v)
  }
  return out
}
