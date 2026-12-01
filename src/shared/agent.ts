import type { Attachment } from './attachments'
import type { ShownItem, ToolItem } from './sessions'
import type { ChatReady } from './chat-ready'

export type ChatProvider = 'claude-code' | 'codex'

export interface AgentStatus {
  provider?: ChatProvider
  role?: 'coordinator'
  transcriptId?: string | null
  sessionId: string | null
  cwd: string
  running: boolean
  busyIn: string | null
  switchBlocked: string | null
  runningSince: string | null
  lastOutputAt: string | null
  lastOutputSource: 'stream' | 'live-file' | null
  processAlive: boolean | null
  working: QueuedMessage | null
  queued: QueuedMessage[]
  failed: FailedMessage[]
  lastRun: LastRun | null
  permissionMode: string
  error: string | null
}

export interface FailedMessage extends QueuedMessage {
  error: string
  at: string
  ran: boolean
  retryAt?: string
}

export interface LastRun {
  id: string
  sessionId?: string
  outcome: 'completed' | 'stopped' | 'failed'
  at: string
}

export interface QueuedMessage {
  id: string
  text: string
  attachments: Attachment[]
  handed?: boolean
}

export const RETRACT_MARK = '[Retracted by the user]'

export interface AgentView {
  status: AgentStatus
  usage: ChatUsage
  items: ShownItem[]
  omitted: number
  forkPreview?: boolean
  snapshot?: boolean
  old?: boolean
  partial?: boolean
}

export interface LiveReply {
  text: string
  tools: ToolItem[]
  textAfter: number
}

export interface ChatSummary {
  provider?: ChatProvider
  transcriptId?: string | null
  id: string
  title: string
  named: boolean
  createdAt: string
  updatedAt: string
  archived: boolean
  empty: boolean
  logged: boolean
  queued: number
  failed: number
  running: boolean
  host?: string
  active: boolean
  ready?: ChatReady
  agent?: string
  rolledInto?: string
  earlier?: string[]
}

export interface ChatMatch {
  chat: ChatSummary
  title: boolean
  snippets: { text: string; at: number; length: number }[]
}

export interface SlashCommand {
  name: string
  description: string
  argumentHint: string
}

export interface ChatCommands {
  commands: SlashCommand[]
  models: { id: string; name: string }[]
  at: string | null
  error: string | null
}

export interface ClaudeOptions {
  managed: boolean
  model: string
  fallback: string | null
}

export interface UsageWindow {
  utilization: number
  resetsAt: string | null
}

export interface QuotaBucket {
  id: string
  models: string[]
  gemini: boolean
  remaining: number
  resetsAt: string | null
  limiting: boolean
  lastReset: { at: string; from: number; to: number; previousResetsAt: string | null } | null
  history: QuotaReading[]
}

export interface QuotaReading {
  at: string
  remaining: number
  resetsAt: string | null
}

export interface LimitBurn {
  perHour: number | null
  perDay: number | null
  runsOutAt: string | null
  projected: boolean
  since: string | null
}

export interface ContextCategory {
  id: string
  name: string
  tokens: number
  kind: 'used' | 'deferred' | 'buffer' | 'free'
}

export interface ContextBreakdown {
  categories: ContextCategory[]
  total: number
  window: number
  windowSource: string
  compactAt: number | null
  at: string
}

export interface ChatContext {
  breakdown: ContextBreakdown | null
  measuring: boolean
  error: string | null
  autoCompactWindow: number | null
  defaultWindow: number | null
  managed: boolean
}

export interface ChatUsage {
  provider?: 'claude-code' | 'codex' | 'neon'
  model: string | null
  context: { used: number; window: number | null } | null
  limits: { session: UsageWindow | null; week: UsageWindow | null; seenAt: string; burn?: { session: LimitBurn | null; week: LimitBurn | null }; source?: 'gemini'; error?: string; buckets?: QuotaBucket[] } | null
  stats?: ChatStats | null
}

export interface ChatStats {
  turns: number
  steps: number
  toolCalls: number
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
  modelMs: number
  toolMs: number
  firstTokenMs: number
  firstTokenCalls: number
}
