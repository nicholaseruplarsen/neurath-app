import type { Attachment } from './attachments'
import type { ToolView } from './tools'

export type Provider = 'claude-code' | 'codex'

export interface SessionSummary {
  provider: Provider
  id: string
  title: string
  cwd: string | null
  branch: string | null
  updatedAt: string
  startedAt: string | null
  cliVersion: string | null
  path: string
  sizeBytes: number
  forkOf?: string
  archived?: boolean
  cloud?: CloudSession
  box?: string
}

export interface CloudSession {
  title: string
  url: string | null
  status: string | null
  coordinator: boolean
  updatedAt: string
}

export type CloudStatus =
  | { state: 'off' }
  | { state: 'waiting' }
  | { state: 'ok'; at: string; sessions: number; copied: number }
  | { state: 'error'; at: string; reason: string }

export type SessionItem =
  | { kind: 'message'; role: 'user' | 'assistant'; time: string | null; text: string; attachments?: Attachment[]; id?: string; recalled?: Recalled[]; via?: string; viaFrom?: { chat: string; call: string }; model?: string; command?: string }
  | ToolItem
  | { kind: 'event'; time: string | null; text: string; goal?: string; how?: string; gap?: { from: number; to: number } }

export interface ToolItem {
  kind: 'tool'
  id?: string
  name: string
  args: string
  time: string | null
  ended?: string | null
  status: 'ok' | 'error' | 'pending'
  output: string
  cwd?: string | null
  view?: ToolView
  writing?: number
  images?: Attachment[]
}

export interface ItemPlace {
  index: number
  clipped?: { field: 'text' | 'output' | 'args' | 'raw'; chars: number }
  cold?: true
}

export type ShownItem = SessionItem & ItemPlace

export interface SessionTranscript {
  summary: SessionSummary
  items: ShownItem[]
  omitted: number
  resumeCommand: string
  worked?: WorkTime
  snapshot?: boolean
}

export interface WorkTime {
  beforeMs: number
  lastStart: string | null
  lastEnd: string | null
}

export interface SessionStores {
  claudeDir: string
  codexDir: string
  claudeAppDir?: string | null
  summaryCache?: string | null
  cloud?: CloudConfig | null
}

export interface CloudConfig {
  dir: string | null
  api: string
  token: string | null
  org: string | null
}

export interface WorkerLink {
  worker: SessionSummary
  evidence: string
}

export interface Orchestration {
  lead: SessionSummary
  workers: WorkerLink[]
}

export interface ActivityView {
  inProgress: Orchestration[]
  recent: Orchestration[]
}

export interface SearchMatch {
  index: number
  field: 'text' | 'output' | 'args' | 'attachment'
  snippet: string
  at: number
  length: number
  offset: number
}

export interface Recalled {
  provider: Provider
  id: string
  title: string
  cwd: string | null
  updatedAt: string
  path: string
  message: number
  passages: { role: 'user' | 'assistant'; text: string }[]
  find: string
  held?: number
}

export interface SessionHit {
  provider: Provider
  id: string
  phrase: boolean
  matches: number
  snippets: { text: string; at: number; length: number; role: 'user' | 'assistant' }[]
}

export interface SessionSearch {
  hits: SessionHit[]
  indexed: number
  total: number
}
