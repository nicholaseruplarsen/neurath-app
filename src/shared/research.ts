import type { JudgeReview } from './judge'

export interface ResearchSession {
  id: string
  title: string
  cwd: string
  updatedAt: string
  workers: string[]
}

export interface ResearchView {
  sessions: ResearchSession[]
  experiments: number | null
  runlogError: string | null
  reviews: JudgeReview[]
}

export interface ResearchGroup {
  id: string
  name: string
  lead: string
  cc?: string[]
  dataQuality?: string
  about: string
  repo?: { dir: string; branch: string }
  ledger?: { jsonl: string; md?: string }
  files: Record<'experiments' | 'predictions' | 'results' | 'deadEnds' | 'harness', string[]>
  extraDirs?: string[]
  platformAudit?: string
  preregDirs?: string[]
  runlog?: boolean
  runlogProject?: string
  tracker?: string[]
  kb?: string[]
  everyHours: number
  waitForLedger?: boolean
}

export type GroupLedger =
  | {
      state: 'ok'
      path: string
      experiments: number
      postmortems: number
      crossTrack: number
      hits: number
      misses: number
      scoredOther?: number
      unscored: number
      scorings?: number
      addenda?: number
      orphans?: string[]
      otherKinds?: { kind: string; rows: number }[]
      badLines?: number
      updatedAt: string | null
    }
  | { state: 'missing'; path: string | null }
  | { state: 'error'; error: string }

export function ledgerSummary(v: Extract<GroupLedger, { state: 'ok' }>): string {
  const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`
  const verdicts = [`${v.hits} inside their frozen 90% interval`, `${v.misses} outside`]
  if (v.scoredOther) verdicts.push(`${v.scoredOther} scored without an interval verdict`)
  verdicts.push(`${v.unscored} unscored`)
  const parts = [`${n(v.experiments, 'experiment')} (${verdicts.join(', ')})`]
  if (v.scorings) parts.push(n(v.scorings, 'scoring row'))
  if (v.addenda) parts.push(n(v.addenda, 'addendum', 'addenda'))
  parts.push(n(v.postmortems, 'post-mortem'), n(v.crossTrack, 'cross-track note'))
  let line = parts.join(', ')
  if (v.otherKinds?.length) line += `; rows of kinds the reader doesn’t count: ${v.otherKinds.map((k) => `${k.kind} ×${k.rows}`).join(', ')}`
  if (v.orphans?.length) line += `; scoring rows or addenda whose experiment isn’t in the ledger: ${v.orphans.join(', ')}`
  if (v.badLines) line += `; ${n(v.badLines, 'line')} that aren’t a JSON object`
  return line
}

export interface GroupView {
  group: Pick<ResearchGroup, 'id' | 'name' | 'lead' | 'cc' | 'dataQuality' | 'about' | 'everyHours' | 'runlog'> & { repo: string | null }
  ledger: GroupLedger
  inputs: Record<keyof ResearchGroup['files'], number> | null
  reviews: JudgeReview[]
  sent: { review: string; at: string; to: string[]; error: string | null } | null
  nextAt: string | null
  scheduled: boolean
}

export interface ResearchGroupsView {
  host: string
  owner: string
  scope: string[] | null
  groups: GroupView[]
}
