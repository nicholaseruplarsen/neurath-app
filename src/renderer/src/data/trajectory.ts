import { usePolled } from './polled'
import type { Provider } from './sessions'
import type { Trajectory, TrajectoryLane, TrajectoryResources, TrajectoryStep } from '../../../shared/trajectory'

export function useTrajectory(provider: Provider, id: string) {
  return usePolled(`trajectory:${provider}:${id}`, () => window.neurath.call<Trajectory | null>('sessions.trajectory', provider, id), 5000)
}

export const sessionViewKey = (provider: Provider, id: string) => `session.view:${provider}:${id}`
export type SessionView = 'chat' | 'trajectory'

export function duration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  const m = Math.floor(ms / 60_000)
  const s = Math.round((ms - m * 60_000) / 1000)
  return m < 60 ? `${m}m ${String(s).padStart(2, '0')}s` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

export const laneOf = (s: TrajectoryStep): TrajectoryLane => (s.kind === 'assistant' ? 'model' : s.kind === 'tool' ? 'tools' : 'input')

interface Block {
  lane: TrajectoryLane
  left: number
  width: number
  step: number | null
  label: string
  error?: boolean
}

export function blocks(t: Trajectory): Block[] {
  const total = Math.max(t.totalMs, 1)
  const at = (start: number, ms: number) => ({ left: (start / total) * 100, width: Math.max((ms / total) * 100, 0.15) })
  const out: Block[] = []
  t.turns.forEach((turn, i) => {
    const prev = t.turns[i - 1]
    const from = prev ? prev.start + prev.ms : 0
    if (turn.start > from) out.push({ lane: 'input', ...at(from, turn.start - from), step: null, label: `Waited ${duration(turn.start - from)} for prompt ${turn.turn}` })
  })
  t.steps.forEach((s, i) => {
    if (s.kind === 'user') out.push({ lane: 'input', ...at(s.start, 0), step: i, label: `Prompt ${s.turn}: ${s.text.slice(0, 120)}` })
    else if (s.kind === 'assistant') out.push({ lane: 'model', ...at(s.start, s.ms), step: i, label: `Model, ${duration(s.ms)}: ${s.text.slice(0, 120)}` })
    else if (s.kind === 'tool') out.push({ lane: 'tools', ...at(s.start, s.ms), step: i, label: `${s.name}, ${duration(s.ms)}`, error: s.error })
  })
  return out
}

export const matches = (s: TrajectoryStep, query: string) => {
  const q = query.trim().toLowerCase()
  return !q || `${s.kind} ${s.name ?? ''} ${s.text} ${s.result ?? ''}`.toLowerCase().includes(q)
}

export { memory } from './resources'

export const isHeavyStep = (s: TrajectoryStep): boolean => (s.peakCpu ?? 0) >= 300 || (s.peakMb ?? 0) >= 4096

export function areaPath(r: TrajectoryResources, totalMs: number, value: (p: TrajectoryResources['points'][number]) => number, top: number): string {
  if (!r.points.length || top <= 0) return ''
  const x = (at: number) => ((at / Math.max(totalMs, 1)) * 100).toFixed(2)
  const y = (v: number) => (100 - Math.min(v / top, 1) * 100).toFixed(1)
  let d = `M${x(r.points[0].at)} 100`
  r.points.forEach((p, i) => {
    const until = r.points[i + 1]?.at ?? totalMs
    d += ` L${x(p.at)} ${y(value(p))} L${x(until)} ${y(value(p))}`
  })
  return `${d} L100 100 Z`
}
