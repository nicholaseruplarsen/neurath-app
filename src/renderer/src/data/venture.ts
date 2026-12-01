import { useEffect, useState, type RefObject } from 'react'
import { usePolled, warm } from './polled'
import { updatePersistent } from './persist'
import { rememberOpened } from './goto'
import { LIVE_MS } from './live-agents'
import type { ClaudeProject, ProjectsResult } from '../../../shared/projects'
import type { LogId, StageId, Watchdog, VentureAgent, VentureLog, VentureView } from '../../../shared/venture'

export type { ClaudeProject } from '../../../shared/projects'
export type { CycleRun, DataProvider, Health, LiveModel, LogId, RepoView, Stage, StageId, Tally, TallyRun, TouchedFile, Watchdog, VentureAgent, VentureLog, VentureView } from '../../../shared/venture'
export { LOGS } from '../../../shared/venture'
export type { Task } from '../../../shared/coordinator'

const WORKING_MS = 10 * 60_000

export function useVenture() {
  return usePolled<VentureView | null>('venture.view', () => window.neurath.call<VentureView | null>('venture.view'), (v) =>
    v?.ok && v.health.state === 'waiting' ? 1500 : v?.ok && v.agents.some((a) => agentState(a) === 'working') ? 5000 : 15_000
  )
}

export type AgentState = 'working' | 'recent' | 'idle'

export function agentState(a: VentureAgent, now = Date.now()): AgentState {
  const age = now - Date.parse(a.updatedAt)
  return age < WORKING_MS ? 'working' : age < LIVE_MS ? 'recent' : 'idle'
}

export function agentsOn(agents: VentureAgent[], stage: StageId | null): VentureAgent[] {
  return agents.filter((a) => a.stage === stage)
}

export function ventureProject(projects: ProjectsResult | null, root: string): ClaudeProject | null {
  if (!projects?.ok) return null
  const inRoot = (f: string) => f === root || f.startsWith(`${root}/`)
  return projects.projects.find((p) => p.folders.some(inRoot)) ?? projects.projects.find((p) => /venture/i.test(p.name)) ?? null
}

export function openInExplorer(path: string, dir: boolean): void {
  const parts = path.split('/')
  const name = parts.pop() ?? ''
  const place = dir ? { root: path, expanded: [], open: null } : { root: parts.join('/') || '/', expanded: [], open: name }
  updatePersistent('files.place', { root: null, expanded: [], open: null } as { root: string | null; expanded: string[]; open: string | null }, place)
  updatePersistent<'tern' | 'explorer'>('files.view', 'tern', 'explorer')
  if (!dir) rememberOpened(path)
  window.location.hash = '/files'
}

export function changesLabel(n: number): string {
  return n === 0 ? 'clean' : `${n} changed`
}

export function sharpe(n: number): string {
  return n.toFixed(2).replace('-', '−')
}

export function useNow(everyMs = 1000): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    let t: ReturnType<typeof setInterval> | null = null
    const set = () => {
      if (t) clearInterval(t)
      t = null
      if (document.hidden) return
      setNow(Date.now())
      t = setInterval(() => setNow(Date.now()), everyMs)
    }
    set()
    document.addEventListener('visibilitychange', set)
    return () => {
      if (t) clearInterval(t)
      document.removeEventListener('visibilitychange', set)
    }
  }, [everyMs])
  return now
}

export function useWireLayout(ref: RefObject<HTMLElement | SVGSVGElement | null>, key: string): { width: number; height: number; ys: number[]; portY: number } {
  const [layout, setLayout] = useState({ width: 0, height: 0, ys: [] as number[], portY: 0 })
  useEffect(() => {
    const el = ref.current
    const floor = el?.parentElement
    if (!el || !floor) return
    const measure = () => {
      const box = el.getBoundingClientRect()
      const rows = new Map<number, number>()
      const ys = [...floor.querySelectorAll('[data-provider]')].map((t) => {
        const r = t.getBoundingClientRect()
        const mid = Math.round(r.top - box.top + r.height / 2)
        const n = rows.get(mid) ?? 0
        rows.set(mid, n + 1)
        return mid + n * 4 - 6
      })
      const port = floor.querySelector('.wr-port')?.getBoundingClientRect()
      setLayout({ width: box.width, height: box.height, ys, portY: port ? Math.round(port.top - box.top + port.height / 2) : 0 })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(floor)
    return () => ro.disconnect()
  }, [ref, key])
  return layout
}

export function countdown(iso: string, now: number): string {
  const ms = Date.parse(iso) - now
  const span = (m: number) => (m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${Math.floor(m / 1440)} d`)
  if (ms >= 0) return ms < 60_000 ? 'in under a minute' : `in ${span(Math.floor(ms / 60_000))}`
  return -ms < 60_000 ? 'due now' : `${span(Math.floor(-ms / 60_000))} late`
}

export const DUE_GRACE_MS = 75 * 60_000

export function wires(ys: number[], width: number, portY: number): string[] {
  const c = (width * 0.55).toFixed(1)
  const d = (width * 0.45).toFixed(1)
  return ys.map((y) => `M0 ${y} C${c} ${y} ${d} ${portY} ${width.toFixed(1)} ${portY}`)
}

const loadLog = (id: LogId) => () => window.neurath.call<VentureLog | null>('venture.log', id)

export const warmVentureLog = (id: LogId): void => void warm(`venture.log:${id}`, loadLog(id))

export function useVentureLog(id: LogId) {
  return usePolled<VentureLog | null>(`venture.log:${id}`, loadLog(id), (v) => (v?.ok && v.running ? 3000 : 20_000))
}

export function useWatchdog() {
  return usePolled<Watchdog | null>('venture.watchdog', () => window.neurath.call<Watchdog | null>('venture.watchdog'), (v) =>
    v?.working || v?.tasks.some((t) => t.state === 'running') ? 3000 : 10_000
  )
}


export function linesFor(lines: string[], source: string | null): string[] {
  if (!source) return lines
  const mine = (l: string) => l.includes(`"${source}/`) || l.includes(` ${source}/`) || l.startsWith(`${source}/`) || l.includes(`"job": "${source}"`)
  return lines.filter((l) => /^(Started|Finished|Exit status): /.test(l) || mine(l))
}

export function lineTone(line: string): 'bad' | 'ok' | null {
  if (/"status": "error"|Traceback|Error\b|error:|Exit status: [1-9]/.test(line)) return 'bad'
  if (/"status": "ok"|Exit status: 0/.test(line)) return 'ok'
  return null
}
