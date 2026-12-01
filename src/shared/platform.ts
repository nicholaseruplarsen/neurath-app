
export const PLATFORM_PROJECTS = ['venture', 'seer', 'lab'] as const

export interface PlatformStatus {
  platform: string
  mlflow: string
  tunnel: string | null
  tunnelError: string | null
}

export interface RunSummary {
  run_id: string
  project: string
  effort: string | null
  title: string
  status: string
  started: number | null
  card_sha256: string
  gate_a: boolean | null
  n_predictions?: number
  verdicts?: string[]
}

export interface RunList {
  built: string | null
  error: string | null
  n: number
  runs: RunSummary[]
  partial?: boolean
}

export interface Gate {
  pass: boolean
  reasons?: string[]
}

export interface Prediction {
  seq: number
  coord_id: string | null
  title?: string
  quantity_key: string | null
  quantiles: Record<string, number> | null
  status?: string
  observed: number | null
  pit: number | null
  is90: number | null
  verdict: string | null
  holds: unknown[]
  partial: unknown
  annotations: unknown[]
}

export interface RunCard {
  run_id: string
  project: string
  effort: string | null
  title: string
  status: string
  started: number | null
  ended: number | null
  built: string
  card_sha256: string
  source?: { kind?: string; ref?: string; [k: string]: unknown } | null
  machine?: string | null
  backend?: string | null
  seed?: unknown
  wall_s?: number | null
  cost_usd?: number | null
  exit?: number | null
  code?: {
    repo?: string | null
    commit?: string | null
    remote_url?: string | null
    dirty?: boolean | null
    backed_up?: boolean | null
    backed_up_checked?: string | null
    config_committed?: boolean | null
    commit_url?: string | null
    [k: string]: unknown
  } | null
  env?: Record<string, unknown> | null
  data?: { name?: string; version?: string; manifest_md5?: string }[] | null
  evaluator?: { stamp?: string | null; binding_notes?: string | null } | null
  config?: Record<string, unknown> | null
  metrics?: Record<string, number | string | null> | null
  curves?: string[] | null
  artifacts?: { path: string; sha256?: string | null; uri?: string | null }[] | null
  predictions?: Prediction[] | null
  placebo?: unknown
  gates?: { a?: Gate; b?: Gate } | null
  links?: { mlflow_run_url?: string | null; mlflow_run_id?: string | null; ticket?: string | null; kb_post?: string | null; [k: string]: unknown } | null
  log_tail?: string | null
}

export interface RunCompare {
  cards: RunCard[]
  config_diff: Record<string, unknown[]>
  metric_table: Record<string, Record<string, number | string | null> | (number | string | null)[]>
  shared_curves: string[]
}

export interface GateSummary {
  built: string | null
  gate_a_would_refuse: number
  gate_b_would_refuse: number
  gate_b_backlog: number
  of_cards?: number
  gate_a?: { run_id: string; project: string; effort: string | null; why: string[] }[]
}

export interface PlatformCurve {
  run: string
  metric: string
  points: { step: number; value: number; at: number }[]
}
