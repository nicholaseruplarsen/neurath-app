export type TrajectoryLane = 'input' | 'model' | 'tools'

export interface TrajectoryStep {
  kind: 'user' | 'context' | 'assistant' | 'tool'
  turn: number
  start: number
  ms: number
  text: string
  name?: string
  result?: string
  error?: boolean
  outputTokens?: number
  contextTokens?: number
  chars?: number
  peakCpu?: number
  peakMb?: number
  programs?: string
}

export interface TrajectoryResources {
  recorded: boolean
  cores: number
  points: { at: number; cpu: number; mb: number }[]
  peakCpu: number
  peakMb: number
  peakCpuStep: number | null
}

export interface TrajectoryTurn {
  turn: number
  start: number
  ms: number
  modelMs: number
  toolMs: number
  otherMs: number
  modelCalls: number
  toolCalls: number
  prompt: string
}

export interface Trajectory {
  id: string
  title: string
  startedAt: string | null
  totalMs: number
  modelMs: number
  toolMs: number
  idleMs: number
  modelCalls: number
  toolCalls: number
  contextFirst: number | null
  contextLast: number | null
  turns: TrajectoryTurn[]
  steps: TrajectoryStep[]
  resources?: TrajectoryResources
  text: string
}
