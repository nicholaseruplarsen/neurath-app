import type { KbPostInfo } from './kb'
import type { TeamMember, TeamProject } from './team'
import type { TrackerProject, TrackerRunRow, TrackerTrack } from './tracker'

export interface TeamMetric { key: string; label: string; max?: number; lower?: boolean }
export interface TeamLinks { tracker?: string[]; kb?: string[]; metric?: TeamMetric }

export interface BoardTrack { track: TrackerTrack; selection: string; best: number | null; bestRun: TrackerRunRow | null }
export interface BoardRun { run: TrackerRunRow; value: number; track: string }
export interface BoardPerson { id: string; name: string; kind: 'member' | 'agent'; on: string | null; notes: number; last: string | null }
export interface TeamBoard {
  metric: TeamMetric | null
  best: BoardRun | null
  tracks: BoardTrack[]
  scoreboard: BoardRun[]
  notes: KbPostInfo[]
  people: BoardPerson[]
  runs: number
  answered: number
  lastRun: number | null
}

export const linksOf = (p: TeamProject): TeamLinks => {
  const x = p as TeamProject & TeamLinks
  return { tracker: x.tracker, kb: x.kb, metric: x.metric }
}

const under = (id: string, prefix: string) => id === prefix || id.startsWith(prefix + '/')

export function boardTracks(tree: TrackerProject[], links: TeamLinks): { track: TrackerTrack; selection: string }[] {
  const want = links.tracker ?? []
  const out: { track: TrackerTrack; selection: string }[] = []
  for (const p of tree) for (const t of p.tracks) {
    if (want.includes(p.key) || t.experiments.some(e => want.some(w => under(e.name, w)))) out.push({ track: t, selection: `${p.key}/${t.key}` })
  }
  return out
}

export const metricOf = (r: TrackerRunRow, m: TeamMetric): number | null => {
  const v = r.values[`m:${m.key}`]
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

const better = (m: TeamMetric) => (a: number, b: number) => (m.lower ? a - b : b - a)

export function runLabel(r: TrackerRunRow): string {
  const algo = r.values['p:algo']
  return typeof algo === 'string' && algo ? algo : r.name
}

export function buildBoard(input: {
  project: TeamProject
  members: TeamMember[]
  tracks: { track: TrackerTrack; selection: string }[]
  runs: Record<string, TrackerRunRow[]>
  posts: KbPostInfo[]
}): TeamBoard {
  const { project, members, tracks, runs, posts } = input
  const links = linksOf(project)
  const m = links.metric ?? null
  const scored: BoardRun[] = []
  const boardTracks: BoardTrack[] = tracks.map(({ track, selection }) => {
    let best: BoardRun | null = null
    for (const r of runs[selection] ?? []) {
      if (r.hidden || !m) continue
      const v = metricOf(r, m)
      if (v === null) continue
      const b = { run: r, value: v, track: track.name }
      scored.push(b)
      if (!best || better(m)(v, best.value) < 0) best = b
    }
    return { track, selection, best: best?.value ?? null, bestRun: best?.run ?? null }
  })
  if (m) scored.sort((a, b) => better(m)(a.value, b.value))
  const prefixes = links.kb ?? []
  const notes = posts.filter(p => prefixes.some(k => under(p.id, k))).sort((a, b) => (b.updated ?? '').localeCompare(a.updated ?? ''))
  const agents = new Map<string, BoardPerson>()
  for (const n of notes) for (const who of new Set([n.updatedBy, n.createdBy])) {
    if (!who) continue
    const a = agents.get(who) ?? { id: `agent:${who}`, name: who, kind: 'agent' as const, on: null, notes: 0, last: null }
    a.notes++
    if (!a.last || (n.updated ?? '') > a.last) { a.last = n.updated; a.on = n.title }
    agents.set(who, a)
  }
  const seat = (id: string) => project.seats.find(s => s.member === id)
  const people: BoardPerson[] = members.map(mm => {
    const s = seat(mm.id)
    const doing = s?.items.find(i => i.state === 'doing')
    return { id: mm.id, name: mm.name, kind: 'member', on: doing?.text ?? s?.mandate ?? null, notes: 0, last: null }
  })
  const humans = new Set(members.map(x => x.name.toLowerCase()))
  for (const a of [...agents.values()].sort((x, y) => (y.last ?? '').localeCompare(x.last ?? ''))) {
    const h = people.find(p => p.kind === 'member' && p.name.toLowerCase() === a.name.toLowerCase())
    if (h) { h.notes = a.notes; h.last = a.last; h.on ??= a.on } else if (!humans.has(a.name.toLowerCase())) people.push(a)
  }
  const all = Object.values(runs).flat()
  return {
    metric: m,
    best: scored[0] ?? null,
    tracks: boardTracks,
    scoreboard: scored.slice(0, 10),
    notes,
    people,
    runs: tracks.reduce((n, t) => n + t.track.runs, 0),
    answered: tracks.filter(t => t.track.answer).length,
    lastRun: all.reduce<number | null>((n, r) => (r.start && (!n || r.start > n) ? r.start : n), null),
  }
}

export function formatMetric(v: number, m: TeamMetric): string {
  const s = Number.isInteger(v) ? String(v) : v.toFixed(Math.abs(v) >= 100 ? 0 : 2)
  return m.max !== undefined ? `${s}/${m.max}` : s
}
