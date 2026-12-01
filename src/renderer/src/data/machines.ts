import type { EdgeSpec, MachineSpec, MachineStats, MachinesView } from '../../../shared/machines'
import { usePolled } from './polled'

export const PERIODS = [
  { id: '24h', label: '24 h', ms: 24 * 3_600_000 },
  { id: '7d', label: '7 days', ms: 7 * 24 * 3_600_000 }
] as const
export type PeriodId = (typeof PERIODS)[number]['id']

export function useMachines(period: PeriodId) {
  const ms = PERIODS.find((p) => p.id === period)?.ms ?? PERIODS[0].ms
  return usePolled<MachinesView | null>(`machines:${period}`, () => window.neurath.call('machines.view', ms) as Promise<MachinesView | null>, 30_000)
}

export const W = 760
export const H = 400
export const BOX_W = 150
export const BOX_H = 58

export type DrawnEdge = EdgeSpec & { key: string; count: number; refused: number; seenOnly: boolean }

export function drawnEdges(spec: MachineSpec, stats: MachineStats | undefined): DrawnEdge[] {
  const ids = new Set(spec.states.map((s) => s.id))
  const out: DrawnEdge[] = spec.edges.map((e) => {
    const n = stats?.edges[`${e.from}>${e.to}`]
    return { ...e, key: `${e.from}>${e.to}`, count: n?.count ?? 0, refused: n?.refused ?? 0, seenOnly: false }
  })
  for (const [key, n] of Object.entries(stats?.edges ?? {})) {
    const [from, to] = key.split('>')
    if (!from || !ids.has(from) || !ids.has(to) || out.some((e) => e.key === key)) continue
    out.push({ from, to, label: n.refused && !n.count ? 'refused move' : 'move not in the drawing', key, count: n.count, refused: n.refused, seenOnly: true, bend: 25 })
  }
  return out
}

export const entries = (spec: MachineSpec, stats: MachineStats | undefined) => stats?.edges[`>${spec.start}`]?.count ?? 0

type Point = { x: number; y: number }

function border(s: Point, tx: number, ty: number, w: number, h: number): [number, number] {
  const dx = tx - s.x
  const dy = ty - s.y
  if (!dx && !dy) return [s.x, s.y]
  const k = Math.min(dx ? w / 2 / Math.abs(dx) : Infinity, dy ? h / 2 / Math.abs(dy) : Infinity)
  return [s.x + dx * k, s.y + dy * k]
}

export function curveBetween(a: Point, b: Point, bend: number, w: number, h: number): { d: string; lx: number; ly: number } {
  const mx = (a.x + b.x) / 2
  const my = (a.y + b.y) / 2
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
  const cx = mx + (-(b.y - a.y) / len) * bend
  const cy = my + ((b.x - a.x) / len) * bend
  const [x1, y1] = border(a, cx, cy, w, h)
  const [x2, y2] = border(b, cx, cy, w, h)
  return { d: `M${x1.toFixed(1)},${y1.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`, lx: 0.25 * x1 + 0.5 * cx + 0.25 * x2, ly: 0.25 * y1 + 0.5 * cy + 0.25 * y2 }
}

export function edgeGeometry(spec: MachineSpec, e: EdgeSpec): { d: string; lx: number; ly: number } | null {
  const a = spec.states.find((s) => s.id === e.from)
  const b = spec.states.find((s) => s.id === e.to)
  return a && b ? curveBetween(a, b, (e.bend ?? 0) + 18, BOX_W, BOX_H) : null
}

export const strokeFor = (count: number, max: number) => (count ? 1.4 + 3.2 * (Math.log1p(count) / Math.log1p(Math.max(1, max))) : 1.2)

export function bottleneck(spec: MachineSpec, stats: MachineStats | undefined): string | null {
  let best: string | null = null
  let most = 0
  if (spec.states.filter((s) => (stats?.states[s.id]?.totalMs ?? 0) > 0).length < 2) return null
  for (const s of spec.states) {
    const t = stats?.states[s.id]?.totalMs ?? 0
    if (!s.final && t > most) {
      most = t
      best = s.id
    }
  }
  return best
}

export function duration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '–'
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)} min`
  if (ms < 48 * 3_600_000) return `${(ms / 3_600_000).toFixed(1)} h`
  return `${(ms / 86_400_000).toFixed(1)} days`
}

export const chipText = (e: { count: number; refused: number }) => `${e.count}${e.refused ? ` · ${e.refused}✕` : ''}`
export const chipW = (e: { count: number; refused: number }) => Math.max(28, 14 + 7 * chipText(e).length)

