import { createContext, useCallback, useContext, type ReactNode } from 'react'
import { loadPersistent, updatePersistent, usePersistentState } from './persist'
import { gridKeys, type Pane } from './task-links'

export type AreaView = 'sessions' | 'board' | 'diagram' | 'code' | 'speed' | 'stats' | 'wsl' | 'history'
export type Area = 'top' | 'side' | 'split'

export interface Areas {
  top: AreaView
  side: AreaView
  split: AreaView | null
}

export const AREA_VIEWS: AreaView[] = ['sessions', 'board', 'diagram', 'code', 'speed', 'stats', 'wsl', 'history']

export const viewsFor = (scope: AreasScope | null): AreaView[] =>
  AREA_VIEWS.filter((v) => (v === 'sessions' || v === 'speed' ? !!scope?.[v] : v === 'stats' || v === 'wsl' ? !!scope?.speed : true))

const areasKey = (pane: Pane) => `${pane}.areas`
const oldTopKey = (pane: Pane) => `${pane}.top.view`

const initial = (pane: Pane): Areas => ({ top: loadPersistent<AreaView>(oldTopKey(pane), 'board'), side: 'sessions', split: null })

export function place(a: Areas, area: Area, view: AreaView | null, views: AreaView[] = AREA_VIEWS): Areas {
  if (area === 'split' && view === null) return { ...a, split: null }
  if (view === null) return a
  const old = a[area]
  if (old === view) return a
  const next: Areas = { ...a, [area]: view }
  const fill = old ?? views.find((x) => x !== view && x !== a.top && x !== a.side)!
  for (const other of ['top', 'side', 'split'] as const) if (other !== area && a[other] === view) next[other] = fill
  return next
}

export const spare = (a: Areas, views: AreaView[]): AreaView => views.find((v) => v !== a.top && v !== a.side) ?? 'diagram'

export function useAreas(pane: Pane): [Areas, (area: Area, view: AreaView | null) => void] {
  const scope = useAreasScope()
  const [areas, setAreas] = usePersistentState<Areas>(areasKey(pane), initial(pane))
  const set = useCallback((area: Area, view: AreaView | null) => setAreas((a) => place(a, area, view, viewsFor(scope))), [setAreas, scope])
  return [areas, set]
}

export function showSpeed(): void {
  showView('speed')
}

const EVERY_PANE_TOP_OPEN_KEY = 'harness.board.open'

export function showView(view: AreaView, pane: Pane = 'harness'): void {
  let inTop = false
  updatePersistent<Areas>(areasKey(pane), initial(pane), (a) => {
    inTop = a.top === view
    return a.side === view || a.split === view || inTop ? a : place(a, 'side', view)
  })
  if (inTop) updatePersistent<boolean>(EVERY_PANE_TOP_OPEN_KEY, true, true)
  updatePersistent<boolean | null>(gridKeys(pane).open, null, true)
  if (pane === 'harness') window.location.hash = '/harness'
}

export function showSessionsBeside(pane: Pane): void {
  updatePersistent<Areas>(areasKey(pane), initial(pane), (a) => (a.side === 'sessions' || a.split === 'sessions' ? a : place(a, 'side', 'sessions')))
  updatePersistent<boolean | null>(gridKeys(pane).open, null, false)
}

export const coordinatorKey = (pane: Pane) => `${pane}.areas.coordinator`

export interface AreasScope {
  pane: Pane
  sessions: ReactNode
  label: string
  speed?: ReactNode
}

export const AreasContext = createContext<AreasScope | null>(null)
export const useAreasScope = () => useContext(AreasContext)

export const VIEW_TITLE: Record<AreaView, string> = {
  sessions: 'This screen’s sessions',
  board: 'The board: this orchestrator’s tickets',
  diagram: 'The live diagram: every orchestrator, its tasks, and the messages between them',
  code: 'The code: the repo’s import graph, what changed this week, and the files agents are editing now',
  speed: 'The speed agent: how fast requests become merged PRs, where the time goes, and its review',
  stats: 'Stats: tokens, API-equivalent money, usage limits and activity across every Claude Code session',
  wsl: 'DEVBOX: the box’s CPU, cores, load, GPU, VRAM, RAM, disk, I/O, network and busiest processes, live from btop-graphs',
  history: 'History: what you and the agents did in Neurath, newest first, with an undo where it can be undone'
}
