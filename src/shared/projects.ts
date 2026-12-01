import type { CloudStatus, SessionSummary } from './sessions'

export interface ClaudeProject {
  id: string
  name: string
  icon: string | null
  color: string | null
  hasUnread: boolean
  lastMessageAt: string | null
  pinned: number | null
  sessions: SessionSummary[]
  me: string | null
  folders: string[]
}

export type ProjectsResult =
  | { ok: true; source: string; importedAt: string | null; projects: ClaudeProject[]; cloud: CloudStatus }
  | { ok: false; source: string; reason: string }

export interface ClaudeIcons {
  font: string
  codepoints: Record<string, number>
}
