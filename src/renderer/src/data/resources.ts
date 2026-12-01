import type { ResourcesView, SessionLoad } from '../../../shared/resources'
import { usePolledPick } from './polled'

export type { ResourcesView, SessionLoad }

export const loadResources = () => window.neurath.call<ResourcesView | null>('resources.view')

export interface CardLoad {
  cpu: number
  mb: number
  procs: number
  heaviest: string | null
  programs: string
}
export function useSessionLoad(id: string, paint?: (load: CardLoad | null) => void): { read: boolean; error: string | null; load: Omit<CardLoad, 'cpu' | 'mb'> | null } {
  const find = (r: ResourcesView | null) => cardLoad(r?.sessions.find((s) => s.id === id))
  return usePolledPick(
    'resources.view',
    loadResources,
    5000,
    (r) => {
      const l = find(r)
      return { read: !!r, error: r?.error ?? null, load: l && { procs: l.procs, heaviest: l.heaviest, programs: l.programs } }
    },
    id,
    paint && ((r) => paint(find(r)))
  ).value
}
const cardLoad = (s: SessionLoad | undefined): CardLoad | null =>
  s ? { cpu: Math.round(s.cpu), mb: Math.round(s.mb), procs: s.procs, heaviest: s.heaviest, programs: programsLine(s) } : null

export const memory = (mb: number): string => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`)

export function programsLine(s: SessionLoad): string {
  const shown = s.top.filter((g) => g.name !== 'claude')
  return shown.map((g) => (g.count > 1 ? `${g.name} ×${g.count}` : g.name)).join(' · ')
}

export function totals(view: ResourcesView): { count: number; cpu: number; cap: number; mb: number } {
  return { count: view.sessions.length, cpu: view.sessions.reduce((n, s) => n + s.cpu, 0), cap: view.cores * 100, mb: view.sessions.reduce((n, s) => n + s.mb, 0) }
}
