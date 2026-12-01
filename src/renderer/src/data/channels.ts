import { prefetch, usePolled } from './polled'
import type { ChannelMessage, ChannelThread, ChannelView, ThreadView } from '../../../shared/channels'
import type { SessionSummary } from '../../../shared/sessions'
import type { AttachmentRef } from '../../../shared/attachments'

export type { ChannelMessage, ChannelThread, ChannelView, ThreadView }

export function useChannel(id: string) {
  return usePolled(`channels.timeline:${id}`, () => window.neurath.call<ChannelView>('channels.timeline', id), 8000)
}

const readThread = (id: string, root: string) => () => window.neurath.call<ThreadView>('channels.thread', id, root)

export function useChannelThread(id: string, root: string) {
  return usePolled(`channels.thread:${id}:${root}`, readThread(id, root), 5000)
}

export function prefetchThread(id: string, root: string): void {
  prefetch(`channels.thread:${id}:${root}`, readThread(id, root))
}

export function sendToChannel(id: string, text: string, replyTo: string | null, clientId: string, images: AttachmentRef[] = []): Promise<{ id: string | null }> {
  return window.neurath.call('channels.send', id, text, replyTo, clientId, images)
}

export function threadName(thread: ChannelThread, root?: ChannelMessage | null): string {
  if (thread.title) return thread.title
  const line = root?.body.split('\n').find((l) => l.trim())?.trim()
  if (!line) return 'Untitled thread'
  return line.length > 60 ? `${line.slice(0, 59)}…` : line
}

export const STATE_LABEL: Record<ChannelThread['state'], string> = {
  waiting: 'Needs you',
  working: 'Working',
  idle: 'Open',
  resolved: 'Resolved'
}

export function threadGroups(threads: ChannelThread[]): { state: ChannelThread['state']; threads: ChannelThread[] }[] {
  const order: ChannelThread['state'][] = ['waiting', 'working', 'idle', 'resolved']
  return order.map((state) => ({ state, threads: threads.filter((t) => t.state === state) })).filter((g) => g.threads.length)
}

export function boundSession(id: string, sessions: SessionSummary[]): SessionSummary | null {
  const suffix = id.replace(/^(cse|session)_/, '')
  return sessions.find((s) => s.id.replace(/^(cse|session)_/, '') === suffix) ?? null
}

interface ChecklistStep {
  text: string
  state: 'done' | 'doing' | 'todo'
}

export function checklistSteps(text: string): ChecklistStep[] {
  return text.split('\n').flatMap((line): ChecklistStep[] => {
    const m = /^\s*(\*\*)?\s*([✓✔✱✳*○◯•-])\s+(.+?)(\*\*)?\s*$/.exec(line)
    if (!m) return []
    const mark = m[2]
    return [{ text: m[3].replace(/\*\*$/, ''), state: mark === '✓' || mark === '✔' ? 'done' : mark === '✱' || mark === '✳' || mark === '*' ? 'doing' : 'todo' }]
  })
}
