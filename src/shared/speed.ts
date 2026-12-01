export type SpendKind =
  | 'model'
  | 'ci'
  | 'ship'
  | 'test'
  | 'build'
  | 'agent'
  | 'git'
  | 'read'
  | 'edit'
  | 'editTest'
  | 'other'

export const SPEED_GOAL = 'Owner never waits on Neurath, and agents never waste time on the same slow thing twice.'

export const SPEED_MAX_RUNNING = 3

export const SPEND_KINDS: SpendKind[] =['model', 'ci', 'ship', 'test', 'build', 'agent', 'git', 'read', 'edit', 'editTest', 'other']

export interface Turn {
  key: string
  sessionId: string
  prompt: string
  from: string | null
  verb: string | null
  startedAt: string
  endedAt: string
  wallMs: number
  toolCalls: number
  toolErrors: number
  tokens: Tokens
  spend: Record<SpendKind, number>
  prs: number[]
  live: boolean
  asks: boolean
  blockedMs: number
  empty: boolean
  firstSaveMs?: number | null
}

export interface BlockedSession {
  sessionId: string
  title: string
  asks: number
  blockedMs: number
}

export interface Tokens {
  input: number
  cacheRead: number
  output: number
  thinking: number
  text: number
  toolInput: number
  byTool: Record<ToolInputKind, number>
}

export type ToolInputKind = 'edit' | 'write' | 'shellReplace' | 'shellWrite' | 'shell' | 'other'
export const TOOL_INPUT_KINDS: ToolInputKind[] = ['edit', 'write', 'shellReplace', 'shellWrite', 'shell', 'other']

export interface SlowCall {
  sessionId: string
  turnKey: string
  kind: SpendKind
  what: string
  ms: number
  at: string
  error: boolean
}

export const toMergeTimes = (accepted: { ms: number | null }[]): number[] => accepted.flatMap((a) => (a.ms === null ? [] : [a.ms]))

export interface Accepted {
  number: number
  title: string
  url: string
  sessionId: string
  turnKey: string
  requestedAt: string | null
  mergedAt: string
  ms: number | null
  inWindowAt: string | null
  toWindowMs: number | null
  inRendererAt?: string | null
  toRendererMs?: number | null
  sleptMs?: number
}

export interface ModelPhases {
  firstToken: number
  thinking: number
  writing: number
  tokensPerSecond: number
}

export interface ContextParts {
  calls: number
  total: number
  base: number
  toolResults: number
  conversation: number
  cached: number
}

export interface SessionSpeed {
  id: string
  title: string
  cwd: string
  harness: boolean
  updatedAt: string
}

export type SpeedRange = '1h' | '4h' | '24h' | '7d' | 'all'
export const SPEED_RANGES: SpeedRange[] = ['1h', '4h', '24h', '7d', 'all']
export const RANGE_MS: Record<SpeedRange, number | null> = { '1h': 3600_000, '4h': 4 * 3600_000, '24h': 24 * 3600_000, '7d': 7 * 24 * 3600_000, all: null }
export const isSpeedRange = (v: unknown): v is SpeedRange => SPEED_RANGES.includes(v as SpeedRange)

export interface SpeedLedger {
  range: SpeedRange
  since: string
  sessions: SessionSpeed[]
  turns: Turn[]
  accepted: Accepted[]
  slowest: SlowCall[]
  totals: {
    turns: number
    wallMs: number
    toolCalls: number
    tokens: Tokens
    spend: Record<SpendKind, number>
    merged: number
    medianToMergeMs: number | null
    medianToWindowMs: number | null
    medianToRendererMs?: number | null
    rendered?: number
    rendererBehind?: { ms: number; from: string; to: string } | null
    medianToFirstSaveMs?: number | null
    saves?: number
    model: ModelPhases | null
    context: ContextParts | null
  }
  leftOut?: { sessions: number; wallMs: number }
  blocked?: BlockedSession[]
  githubError: string | null
  procs?: ProcCost
}

export interface ProcGroup {
  key: string
  label: string
  cpu: number
  peakRssMb: number
  runnerRssMb?: number
}

export const AWAKE_PROCS = ['backend', 'renderer', 'gpu', 'other'] as const
export type AwakeProc = (typeof AWAKE_PROCS)[number]
export type AwakeMode = 'idle' | 'use'
export interface AwakeHour {
  hour: string
  awakeMin: number
  idle: { ticks: number; cpu: Record<AwakeProc, number>; total: number } | null
  use: { ticks: number; cpu: Record<AwakeProc, number>; total: number } | null
}
export interface AwakeCpu {
  windowH: number
  hours: AwakeHour[]
  stats: Record<AwakeMode, { hours: number; median: Record<AwakeProc | 'total', number | null>; p90: Record<AwakeProc | 'total', number | null> }>
}

export interface ProcCost {
  file: string
  error: string | null
  hours: { hour: string; ticks: number; cpu: Record<string, number>; rssMb: Record<string, number> }[]
  groups: ProcGroup[]
  awake?: AwakeCpu
  restarts: {
    count: number
    mirrored: number
    medianChatCpuS: number | null
    batches: number
    browserRuns: number
    lastHour?: number
    perHour?: { hour: string; n: number }[]
    recent: { at: string; cause: { task: string; host: string | null; files: string[]; kind?: string } | null; runners: number; chatCpuS: number | null }[]
  } | null
}

import type { Handled, JudgeReview, ReviewState, Suggestion } from './judge'
import type { MeasureView } from './speed-measure'

export type { ReviewState, Suggestion }

export interface SpeedReview extends JudgeReview {
  acted?: { at: string; title: string } | null
  handled?: Record<number, Handled>
  effect: ReviewEffect | null
}

export interface ReviewEffect {
  before: { merged: number; medianToMergeMs: number | null }
  after: { merged: number; medianToMergeMs: number | null }
}

export interface SpeedView {
  ledger: SpeedLedger
  reviews: SpeedReview[]
  auto: boolean
  act: boolean
  actedToday: number
  loop?: SpeedLoopView
  stale?: boolean
  measure?: MeasureView | null
}

export const ACTS_PER_DAY = 5

export type LoopMetric = 'toMerge' | 'toFirstSave' | 'toWindow' | 'ship' | 'cpu'
export const LOOP_METRICS: Record<LoopMetric, { label: string; unit: 'ms' | '%'; about: string }> = {
  toMerge: { label: 'Request to merge', unit: 'ms', about: 'median time from a request to its PR merging (each merged PR)' },
  toFirstSave: { label: 'Request to first save', unit: 'ms', about: 'median time from a request to its first file save (each turn that saved)' },
  toWindow: { label: 'Merge to window', unit: 'ms', about: "median time from a merge to Owner's window having it (each merged PR)" },
  ship: { label: 'Ship time', unit: 'ms', about: 'median `npm run ship` wall time (each merged ship, ~/.neurath/ships/<pr>.json)' },
  cpu: { label: "Neurath's Mac CPU, window idle", unit: '%', about: "mean % of one core Neurath's own processes (backend, renderer, GPU, Electron main, dev preview, headless Chrome, chats; not the rest of the Mac) take while the Mac is awake and the window idle (no journal input in the last 60 s), one sample per awake hour; sleep and window use are left out so the number tracks Neurath, not his day" }
}
export const isLoopMetric = (v: unknown): v is LoopMetric => typeof v === 'string' && v in LOOP_METRICS

export type LoopFixState = 'open' | 'confirmed' | 'not confirmed' | 'dropped' | 'baseline wrong'

export interface LoopFix {
  review: string
  title: string
  why: string
  metric: LoopMetric
  baseline: number | null
  baselineN: number
  sentAt: string
  landed: { number: number; title: string; at: string } | null
  after: number | null
  afterN: number
  state: LoopFixState
  closedAt: string | null
  note: string | null
}

export interface SpeedLoopView {
  on: boolean
  lastRunAt: string | null
  nextRunAt: string | null
  choosing: boolean
  open: LoopFix | null
  history: LoopFix[]
  current: Partial<Record<LoopMetric, { value: number; n: number }>>
}

export const LOOP_SAMPLES = 20
export const LOOP_CONFIRM_RATIO = 0.9
