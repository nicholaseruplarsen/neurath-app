import { useEffect, useState } from 'react'
import { prefetch, usePolled } from './polled'
import type { CodeFile, CodeGraph, CodeLive } from '../../../shared/code-graph'
import type { DiagramNode } from '../../../shared/diagram'
import type { Box } from './diagram'

export type { CodeEdit, CodeFile, CodeGraph, CodeLive } from '../../../shared/code-graph'

const loadGraph = () => window.neurath.call<CodeGraph | null>('code.graph')

export function useCodeGraph() {
  return usePolled<CodeGraph | null>('code.graph', loadGraph, 20_000)
}

export const warmCode = () => prefetch('code.graph', loadGraph)

const CHUNK = 120

export function useChunked(total: number): number {
  const [shown, setShown] = useState(CHUNK)
  useEffect(() => {
    if (shown >= total) return
    const id = requestAnimationFrame(() => setShown((s) => s + CHUNK))
    return () => cancelAnimationFrame(id)
  }, [shown, total])
  return shown
}

export function useCodeLive() {
  return usePolled<CodeLive | null>('code.live', () => window.neurath.call<CodeLive | null>('code.live'), 8000)
}

export function codeSummary(g: CodeGraph | null, live: CodeLive | null): string {
  if (!g) return 'Reading the repo…'
  const lines = g.files.reduce((n, f) => n + f.lines, 0)
  const editing = new Set(live?.edits.map((e) => e.path).filter((p) => g.files.some((f) => f.path === p))).size
  return [`${g.files.length} files`, `${Math.round(lines / 1000)}k lines`, `dev @ ${g.head}`, ...(editing ? [`${editing} being edited`] : [])].join(' · ')
}

export interface Editor {
  name: string
  agent: string | null
  branch: string
  at: number
  chat: string | null
  cwd: string
}

export function editorsByFile(live: CodeLive | null, nodes: DiagramNode[] | undefined): Map<string, Editor[]> {
  const out = new Map<string, Editor[]>()
  for (const e of live?.edits ?? []) {
    const node = nodes?.find((n) => n.kind === 'task' && (n.id === e.chat || (!!n.cwd && (n.cwd === e.worktree || n.cwd.startsWith(`${e.worktree}/`)))))
    const list = out.get(e.path) ?? []
    if (list.some((x) => x.branch === e.branch)) continue
    const agent = node?.doing ? node.name : null
    list.push({ name: agent ?? e.branch, agent, branch: e.branch, at: e.at, chat: node?.id ?? e.chat, cwd: node?.cwd ?? e.worktree })
    out.set(e.path, list)
  }
  return out
}

const ORDER = ['scripts', 'main', 'backend', 'backend/sessions', 'shared', 'renderer/data', 'renderer/components', 'renderer/screens', 'renderer']
const NAMES: Record<string, string> = {
  scripts: 'scripts',
  main: 'main + preload',
  backend: 'backend',
  'backend/sessions': 'backend/sessions',
  shared: 'shared',
  'renderer/data': 'renderer data',
  'renderer/components': 'components',
  'renderer/screens': 'screens',
  renderer: 'renderer root'
}

export interface CodeRegion {
  id: string
  name: string
  count: number
  box: Box
}

export interface CodeEdgeLine {
  from: number
  to: number
  d: string
}

export interface CodeLayout {
  boxes: Box[]
  regions: CodeRegion[]
  edges: CodeEdgeLine[]
  w: number
  h: number
}

const NODE_H = 22
const ROW_GAP = 5
const COL_GAP = 10
const MIN_W = 92
const MAX_W = 184
const REGION_GAP = 34
const PAD = 16
const HEAD = 32
const INSET = 10

export function nodeWidth(lines: number, maxLines: number): number {
  return Math.round(MIN_W + (MAX_W - MIN_W) * Math.sqrt(lines / Math.max(1, maxLines)))
}

export function layoutCode(g: CodeGraph, width: number, height: number): CodeLayout {
  const groups = [...new Set(g.files.map((f) => f.group))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  const byGroup = new Map(groups.map((k) => [k, [] as number[]]))
  g.files.forEach((f, i) => byGroup.get(f.group)!.push(i))
  const maxLines = Math.max(1, ...g.files.map((f) => f.lines))
  const biggest = Math.max(...[...byGroup.values()].map((l) => l.length), 1)
  let best: CodeLayout | null = null
  let bestFit = -1
  for (let rows = 6; rows <= Math.max(6, biggest); rows += 2) {
    const l = place(g, groups, byGroup, rows, maxLines)
    const fit = Math.min(width / l.w, height / l.h)
    if (fit > bestFit + 0.005) {
      best = l
      bestFit = fit
    }
  }
  const out = best ?? place(g, groups, byGroup, 12, maxLines)
  out.edges = edgesOf(g.files, out.boxes)
  return out
}

const rank = (g: string) => (ORDER.includes(g) ? ORDER.indexOf(g) : ORDER.length)

function place(g: CodeGraph, groups: string[], byGroup: Map<string, number[]>, rows: number, maxLines: number): CodeLayout {
  const boxes: Box[] = new Array(g.files.length)
  const regions: CodeRegion[] = []
  let x = PAD
  let bottom = 0
  for (const k of groups) {
    const list = byGroup.get(k)!
    const cols = Math.ceil(list.length / rows)
    const depth = Math.min(rows, list.length)
    let cx = x + INSET
    for (let c = 0; c < cols; c++) {
      const col = list.slice(c * depth, (c + 1) * depth)
      const w = Math.max(...col.map((i) => nodeWidth(g.files[i].lines, maxLines)))
      col.forEach((i, r) => (boxes[i] = { x: cx, y: PAD + HEAD + r * (NODE_H + ROW_GAP), w: nodeWidth(g.files[i].lines, maxLines), h: NODE_H }))
      cx += w + COL_GAP
    }
    const h = HEAD + depth * (NODE_H + ROW_GAP) - ROW_GAP + INSET
    regions.push({ id: k, name: NAMES[k] ?? k, count: list.length, box: { x, y: PAD, w: cx - COL_GAP + INSET - x, h } })
    bottom = Math.max(bottom, PAD + h)
    x = cx - COL_GAP + INSET + REGION_GAP
  }
  return { boxes, regions, edges: [], w: x - REGION_GAP + PAD, h: bottom + PAD }
}

function edgesOf(files: CodeFile[], boxes: Box[]): CodeEdgeLine[] {
  const out: CodeEdgeLine[] = []
  files.forEach((f, from) => {
    const a = boxes[from]
    for (const to of f.imports) {
      const b = boxes[to]
      if (!a || !b) continue
      const ay = a.y + a.h / 2
      const by = b.y + b.h / 2
      let d: string
      if (b.x > a.x + a.w) {
        const ax = a.x + a.w
        const dx = Math.max(24, (b.x - ax) / 2)
        d = `M${ax},${ay} C${ax + dx},${ay} ${b.x - dx},${by} ${b.x},${by}`
      } else if (a.x > b.x + b.w) {
        const bx = b.x + b.w
        const dx = Math.max(24, (a.x - bx) / 2)
        d = `M${a.x},${ay} C${a.x - dx},${ay} ${bx + dx},${by} ${bx},${by}`
      } else {
        const bow = 14 + Math.min(60, Math.abs(by - ay) / 4)
        const lx = Math.min(a.x, b.x)
        d = `M${a.x},${ay} C${lx - bow},${ay} ${lx - bow},${by} ${b.x},${by}`
      }
      out.push({ from, to, d })
    }
  })
  return out
}

export function neighbours(files: CodeFile[], i: number): { imports: number[]; importers: number[] } {
  return { imports: files[i]?.imports ?? [], importers: files.flatMap((f, j) => (f.imports.includes(i) ? [j] : [])) }
}

export function step(boxes: Box[], i: number, key: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'): number {
  const a = boxes[i]
  if (!a) return i
  const ax = a.x + a.w / 2
  const ay = a.y + a.h / 2
  let best = i
  let score = Infinity
  boxes.forEach((b, j) => {
    if (j === i || !b) return
    const dx = b.x + b.w / 2 - ax
    const dy = b.y + b.h / 2 - ay
    const along = key === 'ArrowUp' ? -dy : key === 'ArrowDown' ? dy : key === 'ArrowLeft' ? -dx : dx
    const across = key === 'ArrowUp' || key === 'ArrowDown' ? Math.abs(dx) : Math.abs(dy)
    if (along <= 1) return
    const s = along + across * 3
    if (s < score) {
      score = s
      best = j
    }
  })
  return best
}

export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)

export const churnShare = (churn: number, max: number) => (max > 0 ? Math.sqrt(churn / max) : 0)
