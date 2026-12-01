
export type TrackState = 'open' | 'saturated' | 'reopened'
export type Verdict = 'confirmed' | 'denied' | 'open'
export type ValidatorRole = 'internal' | 'external'
export type RefKind = 'sweep' | 'run' | 'prediction' | 'experiment' | 'belief' | 'theory'

export interface ValidatorVerdict {
  verdict: 'saturated' | 'not_saturated'
  by: string
  at: string
  note: string
  review?: string
}

export interface TrackAudit {
  id: string
  state: 'running' | 'done' | 'failed'
  startedAt: string
  finishedAt: string | null
  markdown: string | null
  error: string | null
  costUsd: number | null
  verdict: { verdict: 'saturated' | 'not_saturated'; confidence: number | null; note: string } | null
}

export interface TrackAudits {
  audits: TrackAudit[]
}

export interface TrackLogEntry {
  at: string
  by: string
  what: string
  state: TrackState
}

export interface TrackRecord {
  state: TrackState
  since: string | null
  by: string | null
  reason: string | null
  validators: { internal: ValidatorVerdict | null; external: ValidatorVerdict | null }
  projects?: string[]
  log: TrackLogEntry[]
}

export const EMPTY_TRACK: TrackRecord = { state: 'open', since: null, by: null, reason: null, validators: { internal: null, external: null }, log: [] }

export interface TrackSummary {
  id: string
  title: string
  summary: string
  record: TrackRecord
  posts: number
}

export interface TrackMention {
  track: string
  title: string
  state: TrackState
  posts: { id: string; title: string }[]
}

export interface RunRow {
  run_id: string
  project: string
  effort: string | null
  title: string
  status: string
  started: number | null
  ended: number | null
  cost_usd: number | null
  machine: string | null
  sweeps: string[]
  n_predictions: number
  resolved: number
  inside90: number
  gate_a: boolean | null
}

export interface PredictionRow {
  seq: number
  id: string | null
  quantity: string | null
  q05: number | null
  q50: number | null
  q95: number | null
  observed: number | null
  status: string | null
  inside90: boolean | null
  run: string | null
  sweep?: string | null
  project?: string | null
  effort?: string | null
  resolvedAt?: string | null
}

export interface BeliefRow {
  seq: number
  title: string
  judgement: string | null
  confidence: number | null
  verdict: Verdict
}

export interface InquiryRow {
  kind: 'Experiment' | 'Theory'
  seq: number
  title: string
  status: string | null
  outcome: string | null
  created: string | null
}

export interface EvidenceLite {
  ref: string
  kind: RefKind
  verdict: Verdict
  why: string
  found: boolean
}

export interface Evidence extends EvidenceLite {
  label: string
  runs: RunRow[]
  predictions: PredictionRow[]
  beliefs: BeliefRow[]
  inquiries: InquiryRow[]
  error: string | null
}

export interface TrackIdea extends EvidenceLite {
  post: string
  context: string
}

export interface ChartPoint {
  x: number
  y: number
  lo?: number
  hi?: number
  run?: string | null
  at?: string | null
}

export interface TrackChart {
  id: string
  title: string
  axis: string
  series: { label: string; points: ChartPoint[] }[]
}

export interface Outcome {
  seq: number
  id: string | null
  group: string
  metric: string
  at: string
  z: number
}

export interface TrackNotice {
  at: string
  kind: 'run' | 'postmortem' | 'state' | 'post'
  tone: 'good' | 'bad' | 'info'
  text: string
  ref?: string
}

export interface TrackView {
  id: string
  title: string
  record: TrackRecord
  projects: string[]
  posts: string[]
  runs: RunRow[]
  ideas: TrackIdea[]
  charts: TrackChart[]
  outcomes: Outcome[]
  notices: TrackNotice[]
  built: string
  error: string | null
}

export const REF_RE = /\b(sw-[0-9a-f]{16})\b|\b(e\d{1,2}-p\d{4})\b|\b(e\d{1,2}-\d{4})\b|\bexp-(\d+)\b|\b(Experiment|Belief|Theory) #(\d+)\b/g

export function refOfMatch(m: RegExpMatchArray): string {
  if (m[1]) return m[1]
  if (m[2]) return m[2]
  if (m[3]) return m[3]
  if (m[4]) return `exp-${m[4]}`
  return `${m[5] === 'Experiment' ? 'exp' : m[5]!.toLowerCase()}-${m[6]}`
}

export function kindOfRef(ref: string): RefKind | null {
  if (/^sw-[0-9a-f]{16}$/.test(ref)) return 'sweep'
  if (/^e\d{1,2}-p\d{4}$/.test(ref)) return 'prediction'
  if (/^e\d{1,2}-\d{4}$/.test(ref)) return 'run'
  if (/^exp-\d+$/.test(ref)) return 'experiment'
  if (/^belief-\d+$/.test(ref)) return 'belief'
  if (/^theory-\d+$/.test(ref)) return 'theory'
  return null
}

export function refsIn(text: string): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(REF_RE)) out.add(refOfMatch(m))
  return [...out]
}

export const VERDICT_RULE = 'Confirmed: a Belief judged proven, or at least 80% of resolved predictions inside their 90% interval. Denied: a Belief judged disproven, or under 50% inside. Open: nothing resolved yet, mixed, or unproven.'

export function coverageVerdict(resolved: number, inside: number): Verdict {
  if (!resolved) return 'open'
  const share = inside / resolved
  return share >= 0.8 ? 'confirmed' : share < 0.5 ? 'denied' : 'open'
}

export function beliefVerdict(judgement: string | null | undefined): Verdict {
  return judgement === 'proven' ? 'confirmed' : judgement === 'disproven' ? 'denied' : 'open'
}

export const TRACK_STATES: TrackState[] = ['open', 'saturated', 'reopened']
