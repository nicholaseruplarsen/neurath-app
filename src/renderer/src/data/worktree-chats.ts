import { usePolled } from './polled'
import { openSession } from './chat-open'
import { openTaskInPane } from './task-links'
import { BUSY_MS } from './chat-status'
import type { Provider } from '../../../shared/sessions'
import type { GitGraphWorktree } from '../../../shared/git-graph'

export interface WorktreeChat {
  provider: Provider
  id: string
  title: string
  lastAt: string
  updatedAt: string
  worked: boolean
  viaSubagent: boolean
  archived: boolean
}

export const chatWorking = (c: WorktreeChat, now: number): boolean => now - Date.parse(c.updatedAt) < BUSY_MS

export function useWorktreeChats(path: string): { chats: WorktreeChat[] | null; error: string | null } {
  const branch = path.split('/').pop() || null
  const { value, error } = usePolled(`worktree-chats:${path}`, () => window.neurath.call<WorktreeChat[]>('sessions.forWorktree', path, branch), 5000)
  return { chats: value ? rankChats(value) : null, error }
}

function rankChats(chats: WorktreeChat[]): WorktreeChat[] {
  const now = Date.now()
  return [...chats].sort((a, b) => Number(b.worked) - Number(a.worked) || Number(chatWorking(b, now)) - Number(chatWorking(a, now)) || b.lastAt.localeCompare(a.lastAt))
}

export async function openWorktreeChat(w: GitGraphWorktree, fallback: string): Promise<void> {
  const found = await window.neurath.call<WorktreeChat[]>('sessions.forWorktree', w.path, w.branch).catch(() => null)
  const chat = found && rankChats(found)[0]
  if (!chat) {
    window.location.hash = fallback
    return
  }
  if (window.location.hash.startsWith('#/harness') && chat.provider === 'claude-code') openTaskInPane({ id: chat.id, title: chat.title, cwd: w.path })
  else openSession(chat)
}
