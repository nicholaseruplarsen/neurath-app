export type HiddenReason = 'failed' | 'empty' | 'smoke' | 'test' | 'withdrawn' | 'ledger' | 'deleted'

export interface TrackerStatus {
  url: string
  tunnel: string | null
  cursor: number
  head: number
  syncedAt: number | null
  syncing: boolean
  error: string | null
  runs: number
  points: number
  loaded: boolean
}

export interface TrackerTrack {
  key: string
  project: string
  name: string
  status: string | null
  question: string | null
  answer: string | null
  answerPost: string | null
  record: { beatsNull: number; judged: number; missN: number; missBad: number } | null
  experiments: { id: number; name: string; runs: number }[]
  runs: number
  hidden: number
  last: number | null
}

export interface TrackerProject {
  key: string
  name: string
  tracks: TrackerTrack[]
}

export interface TrackerTree {
  projects: TrackerProject[]
  treeError: string | null
  status: TrackerStatus
}

export interface TrackerRunRow {
  id: string
  exp: number
  expName: string
  name: string
  status: string
  start: number | null
  end: number | null
  labels: string[]
  kind: string | null
  platformExp: string | null
  post: string | null
  commit: string | null
  hidden: HiddenReason | null
  points: number
  values: Record<string, number | string | null>
  cardOnly?: boolean
}

export interface TrackerColumn {
  key: string
  kind: 'metric' | 'param'
  runs: number
}

export interface TrackerRuns {
  rows: TrackerRunRow[]
  hidden: number
  columns: TrackerColumn[]
  shown: string[]
  status: TrackerStatus
}

export interface TrackerMetric {
  key: string
  value: number | null
  step: number
  points: number
}

export interface TrackerRun {
  id: string
  exp: number
  expName: string
  track: { project: string; key: string } | null
  name: string
  status: string
  start: number | null
  end: number | null
  lifecycle: string
  labels: string[]
  user: string
  params: Record<string, string>
  tags: Record<string, string>
  metrics: TrackerMetric[]
  hidden: HiddenReason | null
  post: string | null
  commit: string | null
  commitUrl: string | null
  platformExp: string | null
  cached: boolean
}

export interface TrackerSeries {
  step: number[]
  value: (number | null)[]
}

export type TrackerCurves = Record<string, Record<string, TrackerSeries>>

export interface TrackerOverviewMetric {
  key: string
  runs: number
  multi: boolean
}

export interface TrackerOverview {
  metrics: TrackerOverviewMetric[]
  auto: string[]
  params: { key: string; values: number; runs: number }[]
  runs: Record<string, { params: Record<string, string>; series: Record<string, TrackerSeries> }>
}

export type TrackerLogLine = [number, 'stdout' | 'stderr', number, string]

export interface TrackerLogs {
  lines: TrackerLogLine[]
  total: number
  last: number
  more: boolean
}

export interface TrackerArtifacts {
  files: { path: string; bytes: number }[]
}
