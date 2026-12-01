export interface KnowledgeRef {
  id: string
  seq: number
  title: string
}

export type Quantiles = Record<'q05' | 'q25' | 'q50' | 'q75' | 'q95', number>

export interface Resolution {
  status: 'open' | 'resolved' | 'void' | 'unresolvable' | 'late'
  scorer?: 'coord' | 'runlog'
  observed?: number | null
  pit?: number | null
  is50?: number | null
  is90?: number | null
  logscore?: number | null
  cover50?: number | null
  cover90?: number | null
  optimism?: number | null
  verdict?: 'hit' | 'miss'
  legacy?: boolean
  detail?: string | null
  resolved?: string
  shadow_disagrees?: Record<string, [unknown, unknown]>
}

export interface TheoryRecord {
  n_predictions?: number
  n_resolved?: number
  logscore?: number
  earned?: number | null
  shared_with_rivals?: number
  no_rivals?: boolean
  scorer?: string
  as_of?: string
  n?: number
  fitted_at?: string
}

export interface ParameterFit {
  mean?: number | null
  lo90?: number | null
  hi90?: number | null
  n?: number
}

export interface VariableSpec {
  unit?: string
  fitted_range?: [number, number]
  curve?: { x: number; lo?: number; mid: number; hi?: number }[]
}

export interface TheoryRow {
  id: string
  seq: number
  title: string
  status: string
  key: string | null
  origin: 'coord' | 'venture'
  house_prior: boolean
  explains: string | null
  form: string | null
  variables: Record<string, VariableSpec> | null
  parameters: Record<string, ParameterFit> | null
  regime: unknown
  fit_ref: string | null
  record: TheoryRecord | null
  rivals: (KnowledgeRef | null)[]
  fitted_by: (KnowledgeRef & { fit_point?: { at?: Record<string, number>; value?: number } | null })[]
  discussed_by: (KnowledgeRef | null)[]
  predictions: number[]
  last_refit: string
}

export interface PredictionRow {
  id: string
  seq: number
  title: string
  key: string | null
  origin: 'coord' | 'venture'
  effort: string | null
  theory: KnowledgeRef | null
  made_by: 'theory' | 'agent' | 'house-prior' | null
  author: string | null
  quantity: Record<string, unknown> & { at?: Record<string, number>; key?: string; metric?: string; better?: 'lower' | 'higher' }
  quantiles: Quantiles | null
  registered: string
  legacy: boolean
  resolution: Resolution | null
  tested_by: (KnowledgeRef | null)[]
}

export interface CalibrationSummary {
  n: number
  cover50?: number
  cover90?: number
  nominal?: [number, number]
  mean_pit?: number
  optimism?: number
  mean_is90?: number
  mean_logscore?: number
  pit_hist?: number[]
}

export interface Calibration {
  all: CalibrationSummary
  by_source?: Record<string, CalibrationSummary>
  by_author?: Record<string, CalibrationSummary>
  by_origin?: Record<string, CalibrationSummary>
  by_month: Record<string, CalibrationSummary>
}

export interface StaleBelief extends KnowledgeRef {
  stated: number | null
  earned: number | null
  gap: number | null
  needs_review: boolean
  reviewed_at: string | null
  review_note: string | null
  last_cited: string | null
  origin: 'coord' | 'venture'
  reasons: string[]
}

export interface HousePrior {
  quantity_kind: string
  quantiles: Quantiles
  n: number
  source: string
  fitted_at: string
}

export interface KnowledgeSummary {
  as_of: string
  theories: TheoryRow[]
  predictions: PredictionRow[]
  calibration: Calibration
  house_prior: { prior: HousePrior | null; backtest: CalibrationSummary }
  beliefs: StaleBelief[]
  flags: { theories_without_rivals: number[]; needs_review: number[]; coord: Record<string, string[]> }
  import: { at: string | null; pulled: string | null; created: number; updated: number; errors: string[]; shadow_disagreements: { prediction: string; seq: number; fields: Record<string, unknown> }[] }
}

export type KnowledgeResult = { ok: true; source: string; summary: KnowledgeSummary } | { ok: false; source: string; error: string }

export interface TheoryListRow {
  id: string
  seq: number
  title: string
  status: string
  house_prior: boolean
  form: string | null
  n_predictions: number
  earned: number | null
  has_rival: boolean
}

export interface KnowledgeOverview extends Omit<KnowledgeSummary, 'theories' | 'predictions'> {
  theories: TheoryListRow[]
  counts: { quantile: number; legacy: number; open: number }
}

export type KnowledgeOverviewResult = { ok: true; source: string; summary: KnowledgeOverview } | { ok: false; source: string; error: string }

export type TheoryDetailResult = { ok: true; theory: TheoryRow; predictions: PredictionRow[] } | { ok: false; error: string }
