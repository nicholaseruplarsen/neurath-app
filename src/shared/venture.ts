import type { Task } from './coordinator'
import type { Provider } from './sessions'

export type StageId = 'data' | 'models' | 'frontend' | 'research'

export interface Commit {
  sha: string
  subject: string
  at: string
}

export interface TouchedFile {
  path: string
  at: string | null
}

export interface RepoView {
  name: string
  dir: string
  exists: boolean
  branch: string | null
  changes: number
  commits: Commit[]
  files: TouchedFile[]
}

export interface TallyRun {
  id: string
  at: string
  pairs: number
  windows: string[]
  best: { sharpe: number; pair: string; window: string } | null
}

export type Tally = { ok: true; path: string; runs: number; latest: TallyRun[] } | { ok: false; path: string; reason: string }

export interface Stage {
  id: StageId
  name: string
  role: string
  repos: RepoView[]
}

export interface VentureAgent {
  provider: Provider
  id: string
  title: string
  cwd: string
  where: string
  branch: string | null
  updatedAt: string
  stage: StageId | null
}

export type JobHealth = 'ok' | 'late' | 'error' | 'never'

export interface DataProvider {
  source: string
  jobs: number
  ok: number
  problems: { job: string; health: Exclude<JobHealth, 'ok'>; at: string | null; due: string | null; error: string | null }[]
  health: 'ok' | 'warn' | 'bad'
  lastRefresh: string | null
  nextDue: string | null
  cadenceHours: number
}

export interface LiveModel {
  run: string
  stage: string | null
  deliveryDay: string | null
  issuedAt: string | null
  nextIssue: string
  issueOk: boolean
  refit: string | null
  refitDue: string | null
  refitOk: boolean
  alerts: { key: string; text: string }[]
}

export interface CycleRun {
  startedAt: string | null
  finishedAt: string | null
  exit: number | null
  running: boolean
}

export interface CycleGaps {
  lastAt: string | null
  missed: boolean
  killed: string[]
}

export interface NightlyPublish {
  last: { state: string; started: string | null; finished: string | null; reason: string | null; changed: string[] } | null
  running: boolean
  missedDay: string | null
}

export interface WeatherMap {
  run: string | null
  runId: string | null
  error: string | null
  logErrors: string[]
}

export const LOGS = {
  cycle: { label: 'Datahub cycle', path: 'datahub/data/scheduled-cycle.log', process: '[d]atahub cycle' },
  'live:prepare': { label: 'Live forecast: prepare', path: 'forecast/data/live/prepare.log', process: '[f]orecast/live.py prepare' },
  'live:issue': { label: 'Live forecast: issue', path: 'forecast/data/live/issue.log', process: '[f]orecast/live.py issue' },
  'live:audit': { label: 'Live forecast: audit', path: 'forecast/data/live/audit.log', process: '[f]orecast/live.py audit' },
  'live:score': { label: 'Live forecast: score', path: 'forecast/data/live/score.log', process: '[f]orecast/live.py score' },
  'live:monitor': { label: 'Live forecast: monitor', path: 'forecast/data/live/monitor.log', process: '[f]orecast/live.py monitor' }
} as const

export type LogId = keyof typeof LOGS

export type VentureLog =
  | { ok: true; id: LogId; host: string; path: string; at: string; running: boolean; modifiedAt: string | null; lines: string[] }
  | { ok: false; id: LogId; host: string; path: string; at: string; reason: string }

export interface Watchdog {
  active: boolean
  enabled: boolean
  chat: string | null
  working: boolean
  tasks: Task[]
  open: { key: string; text: string; at: string }[]
  lastWake: string | null
}

export interface StaleZone {
  job: string
  zone: string
  last: string
  peerLast: string
  lagHours: number
}

export type Health =
  | { state: 'waiting'; host: string }
  | { state: 'error'; host: string; at: string; reason: string }
  | {
      state: 'ok'
      host: string
      at: string
      providers: DataProvider[]
      cycleAt: string | null
      live: LiveModel | null
      run: CycleRun | null
      bootAt?: string | null
      cycles?: CycleGaps | null
      nightly?: NightlyPublish | null
      weatherMap?: WeatherMap | null
      staleZones?: StaleZone[]
      note: string | null
    }

export type VentureView =
  | {
      ok: true
      root: string
      stages: Stage[]
      tally: Tally
      agents: VentureAgent[]
      health: Health
    }
  | { ok: false; root: string; reason: string }

export interface Orchestrator {
  id: string
  root: string
  members: { id: string; title: string; repo: string | null; tasks: string[] }[]
}

export type FlowHealth = 'ok' | 'warn' | 'bad' | 'off'

export type Flow =
  | { state: 'waiting'; host: string }
  | { state: 'error'; host: string; at: string; reason: string }
  | {
      state: 'ok'
      host: string
      at: string
      openMeteo: {
        health: FlowHealth
        lastOk: string | null
        logAt: string | null
        errors: string[]
        meter: [number, number] | null
        pulls?: [number, number, number][] | null
        models?: string[]
        rows?: number
        first?: string | null
        last?: string | null
        bytes?: number | null
      } | null
      track: { health: FlowHealth; lastRun: string | null; lastRc: number | null; stalls: number; paused: boolean; stopped: boolean } | null
      staging: { health: FlowHealth; copiedAt: string | null; runsAt: string | null; lastFile: string | null; errors: string[] } | null
      shared: { health: FlowHealth; name: string | null; publishedAt: string | null; files: number | null } | null
      coord: {
        health: FlowHealth
        reachable: boolean
        open: number
        scored: number
        total: number
        error: string | null
        budget?: { daySpent: number; dayCap: number; monthSpent: number; monthCap: number } | null
      }
      box?: BoxSpec | null
      publishers?: Publisher[]
      note: string | null
    }

export interface SourceDetail {
  source: string
  files: string[]
  api?: string | null
  doc: string | null
  datasets: string[]
  zones: string[]
  cadence: number | null
  windows: number
  rows: number
  from: string | null
  to: string | null
  bytes: number | null
  pulls: [number, number, number][]
}

export type SourceDetails =
  | { state: 'waiting'; host: string }
  | { state: 'error'; host: string; at: string; reason: string }
  | { state: 'ok'; host: string; at: string; sources: Record<string, SourceDetail>; note: string | null }

export interface BoxSpec {
  cpu: string | null
  cores: number | null
  mem: number | null
  memFree: number | null
  load: number
  up: number
  disk: number
  diskFree: number
  gpu: { name: string; mem: number; memUsed: number; util: number; temp: number } | null
  cronJobs: number
}

export interface Publisher {
  key: string
  script: string
  health: FlowHealth
  lastRun: string | null
  tail: string[]
  errors: string[]
  ok: number
  cron: string[]
}

export interface SiteFile {
  key: string
  label: string
  url: string
  status: number | null
  bytes: number | null
  at: string | null
  note: string | null
  error: string | null
}

export type Site =
  | { state: 'waiting' }
  | { state: 'ok'; at: string; url: string; status: number | null; ms: number | null; files: SiteFile[] }

export interface R2Bucket {
  name: string
  bytes: number | null
  objects: number | null
  ops: number
  failed: number
  moved: number
  lastOp: string | null
}

export type R2Usage =
  | { state: 'waiting' }
  | { state: 'error'; at: string; reason: string }
  | { state: 'ok'; at: string; buckets: R2Bucket[] }

export interface BoxStats {
  at: string
  cpu: number
  ram: number
  gpu: number | null
  gpuTemp: number | null
  diskRead: number
  diskWrite: number
  netIn: number
  netOut: number
  flows?: NetFlow[]
}

export interface NetFlow {
  pid: number | null
  cmd: string | null
  peer: string
  host: string | null
  serves: number | null
  in: number
  out: number
}
