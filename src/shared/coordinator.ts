export type TaskState = 'running' | 'waiting' | 'needs_you' | 'paused' | 'failed' | 'closed'

export interface TaskPause {
  reason: 'lid'
  resumeWhen: 'mac-awake'
  at: string
}

export interface Task {
  id: string
  coordinator: string
  title: string
  brief: string
  steers?: { at: string; text: string }[]
  done?: string
  doneAt?: string
  cwd: string
  state: TaskState
  createdAt: string
  updatedAt: string
  last: string | null
  log: { at: string; state: TaskState; why: string }[]
  origin?: string
  version?: number
  by?: { event: TaskEvent; actor: string }
  pause?: TaskPause
  seen?: string[]
  ask?: TaskAsk
}

export interface TaskAsk {
  at: string
  default?: string
  waits?: string
  nudged?: true
  fired?: string
}

export const SEEN_MAX = 500

export type TaskEvent = 'send' | 'pause' | 'reopen' | 'turn_started' | 'turn_ended' | 'resume' | 'close'

export const EFFORTS = ['low', 'medium'] as const
export type Effort = (typeof EFFORTS)[number]

export const EFFORT_CAP_NOTE = 'Chats never run above medium: a higher pick (high, xhigh, max) runs at medium.'

export const clampEffort = (v: unknown): Effort => (typeof v === 'string' && /^(medium|high|xhigh|max)$/i.test(v.trim()) ? 'medium' : 'low')

export interface CoordinatorSettings {
  model: string
  effort: Effort
  workerModel: string | null
  workerEffort: Effort
  maxRunning: number
  cloudMaxRunning: number
  codeMode: boolean
}

export const CLOUD_MAX_RUNNING = 20

export const CODE_MODE_NOTE =
  'New task chats start with CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1 and the REPL tool. Claude Code 2.1.328 runs Code Mode only in its interactive terminal, so Neurath’s chats (claude -p) don’t use it yet; this takes effect once Claude Code allows it there. A chat started in Code Mode keeps it, since it can resume only with Code Mode on.'

export interface CoordinatorProject {
  id: string
  name: string
  icon: string | null
  color: string | null
  cwd: string | null
  needsYou: number
  running: number
  open: number
  updatedAt: string
}
