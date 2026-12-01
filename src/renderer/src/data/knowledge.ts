import { usePolled } from '@/data/polled'
import type { KnowledgeOverviewResult, PredictionRow, StaleBelief, TheoryDetailResult, TheoryRow } from '../../../shared/knowledge'

export function useKnowledge() {
  return usePolled('knowledge.summary', () => window.neurath.call<KnowledgeOverviewResult | null>('knowledge.summary'), 60_000)
}

export function useTheory(seq: number) {
  return usePolled(`knowledge.theory ${seq}`, () => window.neurath.call<TheoryDetailResult | null>('knowledge.theory', seq), 60_000)
}

export const KNOWLEDGE_TABS = ['theories', 'calibration', 'beliefs'] as const
export type KnowledgeTab = (typeof KNOWLEDGE_TABS)[number]

export const pct = (v: number | null | undefined): string => (v === null || v === undefined ? '·' : `${Math.round(v * 100)}%`)
export const num = (v: number | null | undefined, digits = 2): string => (v === null || v === undefined || !Number.isFinite(v) ? '·' : Number(v.toFixed(digits)).toString())

export function theoryPredictions(t: TheoryRow, all: PredictionRow[]): PredictionRow[] {
  const mine = new Set(t.predictions)
  return all.filter((p) => mine.has(p.seq))
}

export function plotAxis(t: TheoryRow, preds: PredictionRow[]): string | null {
  for (const p of preds) for (const [k, v] of Object.entries(p.quantity.at ?? {})) if (typeof v === 'number') return k
  for (const f of t.fitted_by) for (const [k, v] of Object.entries(f.fit_point?.at ?? {})) if (typeof v === 'number') return k
  return Object.keys(t.variables ?? {})[0] ?? null
}

export interface PlotMark {
  x: number
  p?: PredictionRow
  fit?: { seq: number; title: string; value: number }
  outside: boolean
}

export interface LawPlot {
  axis: string
  unit: string
  marks: PlotMark[]
  curve: { x: number; lo?: number; mid: number; hi?: number }[]
  range: [number, number] | null
  x: [number, number]
  y: [number, number]
}

export function lawPlot(t: TheoryRow, preds: PredictionRow[]): LawPlot | null {
  const axis = plotAxis(t, preds)
  if (!axis) return null
  const spec = t.variables?.[axis] ?? {}
  const range = spec.fitted_range && spec.fitted_range.length === 2 ? spec.fitted_range : null
  const outside = (x: number) => !!range && (x < range[0] || x > range[1])
  const marks: PlotMark[] = []
  for (const p of preds) {
    const x = p.quantity.at?.[axis]
    if (typeof x === 'number' && p.quantiles) marks.push({ x, p, outside: outside(x) })
  }
  for (const f of t.fitted_by) {
    const x = f.fit_point?.at?.[axis]
    const value = f.fit_point?.value
    if (typeof x === 'number' && typeof value === 'number') marks.push({ x, fit: { seq: f.seq, title: f.title, value }, outside: outside(x) })
  }
  const curve = (spec.curve ?? []).filter((c) => typeof c.x === 'number' && typeof c.mid === 'number')
  if (!marks.length && !curve.length) return null
  const xs = [...marks.map((m) => m.x), ...curve.map((c) => c.x), ...(range ?? [])]
  const ys = [
    ...marks.flatMap((m) => (m.p?.quantiles ? [m.p.quantiles.q05, m.p.quantiles.q95, ...(typeof m.p.resolution?.observed === 'number' ? [m.p.resolution.observed] : [])] : m.fit ? [m.fit.value] : [])),
    ...curve.flatMap((c) => [c.lo ?? c.mid, c.hi ?? c.mid])
  ]
  const pad = (lo: number, hi: number): [number, number] => {
    const span = hi - lo || Math.abs(hi) || 1
    return [lo - span * 0.08, hi + span * 0.08]
  }
  return { axis, unit: spec.unit ?? '', marks, curve, range, x: pad(Math.min(...xs), Math.max(...xs)), y: pad(Math.min(...ys), Math.max(...ys)) }
}

export const scale = ([d0, d1]: [number, number], [r0, r1]: [number, number]) => (v: number) => r0 + ((v - d0) / (d1 - d0 || 1)) * (r1 - r0)

export function ticks([lo, hi]: [number, number], count = 5): number[] {
  const step0 = (hi - lo) / count
  const mag = 10 ** Math.floor(Math.log10(step0 || 1))
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= step0) ?? mag * 10
  const out: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)))
  return out
}

export function orderBeliefs(beliefs: StaleBelief[]): StaleBelief[] {
  const rank = (b: StaleBelief) => (b.needs_review ? 0 : b.gap !== null && Math.abs(b.gap) >= 0.2 ? 1 : 2)
  return [...beliefs].sort((a, b) => rank(a) - rank(b) || Math.abs(b.gap ?? 0) - Math.abs(a.gap ?? 0) || (a.last_cited ?? '').localeCompare(b.last_cited ?? '') || a.seq - b.seq)
}

export const predictionStatus = (p: PredictionRow): string => {
  const r = p.resolution
  if (!r || r.status === 'open') return 'open'
  if (r.status === 'resolved' && p.legacy) return r.verdict ?? 'resolved'
  return r.status
}
