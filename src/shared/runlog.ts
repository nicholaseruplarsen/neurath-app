export interface RunlogTarget {
  url: string
  token: string | undefined
}

export function runlogTarget(env: NodeJS.ProcessEnv): RunlogTarget {
  return {
    url: (env.HARNESS_RUNLOG_URL || env.RUNLOG_URL || (env.HARNESS_AWAY === '1' ? 'http://127.0.0.1:8775' : 'http://127.0.0.1:8765')).replace(/\/+$/, ''),
    token: env.HARNESS_RUNLOG_TOKEN || undefined
  }
}

export type RunlogStatus = { reachable: true; url: string } | { reachable: false; url: string; error: string }

export const RUNLOG_PARTITION = 'persist:runlog'

export const RUNLOG_DEVBOX_URL = 'http://127.0.0.1:8775'

export interface ExperimentRecord {
  id: string
  seq: number
  title: string
  status: string | null
  owner: string | null
  created: string
  modified: string | null
  description: string | null
  outcome: string | null
  labels: string[]
  config: unknown
  producedBy: string[]
  favors: string[]
  proves: string[]
  codeChanges: number
}

export interface RelatedInquiry {
  kind: string
  seq: number
  title: string
  status: string | null
}

export type ExperimentsFull =
  | { ok: true; url: string; experiments: ExperimentRecord[]; related: Record<string, RelatedInquiry> }
  | { ok: false; url: string; error: string }

export interface ExperimentSummary {
  id: string
  seq: number
  title: string
  status: string | null
  created: string
  modified: string | null
  scored: boolean
}

export type ExperimentsResult =
  | { ok: true; url: string; total: number; experiments: ExperimentSummary[] }
  | { ok: false; url: string; error: string }

export type ExperimentResult =
  | { ok: true; url: string; experiment: ExperimentRecord; related: Record<string, RelatedInquiry> }
  | { ok: false; url: string; error: string }

export interface ScoreTable {
  split: string
  columns: string[]
  rows: { pair: string; cells: (string | null)[] }[]
  unscored: number
}

const SCORE_FIELDS: [string, string, (v: unknown) => string | null][] = [
  ['skill', 'Skill', (v) => (typeof v === 'number' ? `${(v * 100).toFixed(1)}%` : null)],
  ['skill_ci90', 'CI90', (v) => (Array.isArray(v) && v.length === 2 ? `[${(v[0] * 100).toFixed(1)}, ${(v[1] * 100).toFixed(1)}]` : null)],
  ['mae', 'MAE', num(1)],
  ['rmse', 'RMSE', num(1)],
  ['bias', 'Bias', num(1)],
  ['n', 'n', num(0)],
  ['coverage', 'Coverage', (v) => (typeof v === 'number' ? `${(v * 100).toFixed(0)}%` : null)]
]

function num(digits: number) {
  return (v: unknown) => (typeof v === 'number' ? v.toFixed(digits) : null)
}

export function scoreTables(config: unknown): ScoreTable[] {
  if (!config || typeof config !== 'object') return []
  const tables: ScoreTable[] = []
  for (const [split, section] of Object.entries(config as Record<string, any>)) {
    const pairs = section?.pairs
    if (!pairs || typeof pairs !== 'object') continue
    const all = Object.entries(pairs as Record<string, Record<string, unknown>>)
    const scored = (v: Record<string, unknown>) => typeof v?.skill === 'number' || typeof v?.mae === 'number'
    const entries = all.filter(([, v]) => scored(v))
    if (!entries.length) continue
    const fields = SCORE_FIELDS.filter(([k]) => entries.some(([, v]) => v && typeof v === 'object' && k in v))
    if (!fields.length) continue
    tables.push({
      split,
      columns: fields.map(([, label]) => label),
      rows: entries.map(([pair, v]) => ({ pair, cells: fields.map(([k, , fmt]) => fmt(v?.[k])) })),
      unscored: all.length - entries.length
    })
  }
  return tables
}
