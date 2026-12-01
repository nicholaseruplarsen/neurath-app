import type { InboxState } from './inbox'

export interface AgentProfile {
  id: string
  name: string
  hue: number
  model: string | null
  title?: string
  role: string
  kind: 'jarvis' | 'orchestrator' | 'task' | 'chat'
  owner: string | null
  coordinator: { id: string; name: string } | null
  state: InboxState
  chat: { title: string | null; cwd: string | null; host: string | null; createdAt: string; lastOpenedAt: string; archived: boolean; scope: string | null; dirs: string[] }
  task: { title: string; state: string; brief: string; createdAt: string; updatedAt: string; last: string | null } | null
  recent: { id: string; at: string; kind: string; from: string; to: string; text: string }[]
  recentTotal?: number
}

export const profileHash = (id: string) => `/agent/${encodeURIComponent(id)}`
