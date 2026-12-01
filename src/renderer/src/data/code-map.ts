import { useCallback, useEffect, useRef, useState } from 'react'
import type { CodeCommit, CodeFile, CodeGraph } from '../../../shared/code-graph'
import type { Box } from './diagram'

export type CodeView = 'map' | 'graph'
export type SizeMode = 'traffic' | 'imports' | 'lines' | 'tokens'
export type ColourMode = 'area' | 'heat' | 'age'

export const VIEW_KEY = 'code.view'
export const SIZE_KEY = 'code.size'
export const COLOUR_KEY = 'code.colour'
export const PANEL_KEY = 'code.panelWidth'
export const PANEL_OPEN_KEY = 'code.panel'
export const rootKey = (pane: string, placement: string) => `code.mapRoot:${pane}:${placement}`
export const pickedKey = (pane: string, placement: string) => `code.picked:${pane}:${placement}`

export const SIZE_MODES: { id: SizeMode; label: string; about: string }[] = [
  { id: 'traffic', label: 'Traffic', about: 'Area by commits this week, plus files agents are editing now' },
  { id: 'imports', label: 'Imports', about: 'Area by how many files import it (fan-in)' },
  { id: 'lines', label: 'Lines', about: 'Area by lines of code' },
  { id: 'tokens', label: 'Tokens', about: 'Area by ≈ Claude tokens: what the file costs in an agent’s context' }
]

export function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}

export const tokensOf = (f: CodeFile) => f.tokens ?? 0

export function tokenNote(g: CodeGraph): string {
  return g.tokenizer ? `≈ Claude tokens, counted by ${g.tokenizer}` : `No token counts: the tokenizer didn’t load${g.tokenizerError ? ` (${g.tokenizerError})` : ''}`
}
export const COLOUR_MODES: { id: ColourMode; label: string; about: string }[] = [
  { id: 'area', label: 'Area', about: 'Colour by the part of the app: backend, renderer, shared, scripts' },
  { id: 'heat', label: 'Heat', about: 'Colour by commits this week' },
  { id: 'age', label: 'Age', about: 'Colour by how long since its last commit' }
]

export const AREAS: { id: string; label: string }[] = [
  { id: 'backend', label: 'Backend' },
  { id: 'data', label: 'Renderer data' },
  { id: 'components', label: 'Components' },
  { id: 'screens', label: 'Screens' },
  { id: 'renderer', label: 'Renderer' },
  { id: 'shared', label: 'Shared' },
  { id: 'main', label: 'Main + preload' },
  { id: 'scripts', label: 'Scripts' }
]

export function areaOf(path: string): string {
  const p = path.split('/')
  if (p[0] === 'scripts') return 'scripts'
  if (p[1] === 'backend') return 'backend'
  if (p[1] === 'shared') return 'shared'
  if (p[1] === 'main' || p[1] === 'preload') return 'main'
  if (p[1] === 'renderer') return p[3] === 'data' ? 'data' : p[3] === 'components' ? 'components' : p[3] === 'screens' ? 'screens' : 'renderer'
  return 'renderer'
}

export const shortPath = (path: string) => path.replace(/^src\/renderer\/src\//, 'renderer/').replace(/^src\//, '')

export function useBoxSize(): [(el: HTMLElement | null) => void, { w: number; h: number }] {
  const [size, setSize] = useState({ w: 0, h: 0 })
  const ro = useRef<ResizeObserver | null>(null)
  const ref = useCallback((el: HTMLElement | null) => {
    ro.current?.disconnect()
    ro.current = null
    if (!el) return
    const measure = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }))
    measure()
    ro.current = new ResizeObserver(measure)
    ro.current.observe(el)
  }, [])
  return [ref, size]
}

const histories = new Map<string, CodeCommit[]>()

export function useFileHistory(path: string | null): { commits: CodeCommit[] | null; error: string | null } {
  const [state, setState] = useState<{ path: string | null; commits: CodeCommit[] | null; error: string | null }>({ path: null, commits: null, error: null })
  useEffect(() => {
    if (!path) return
    let live = true
    window.neurath.call<CodeCommit[]>('code.file', path).then(
      (commits) => {
        histories.set(path, commits)
        if (live) setState({ path, commits, error: null })
      },
      (e: unknown) => live && setState({ path, commits: null, error: e instanceof Error ? e.message : String(e) })
    )
    return () => {
      live = false
    }
  }, [path])
  if (!path) return { commits: null, error: null }
  if (state.path === path) return state
  return { commits: histories.get(path) ?? null, error: null }
}

export function fanIn(files: CodeFile[]): number[] {
  const n = new Array<number>(files.length).fill(0)
  for (const f of files) for (const i of f.imports) n[i]++
  return n
}

export function weigh(f: CodeFile, mode: SizeMode, importers: number, editing: boolean): number {
  if (mode === 'lines') return Math.max(1, f.lines)
  if (mode === 'tokens') return Math.max(1, tokensOf(f))
  if (mode === 'imports') return importers + 0.35
  return f.churn + (editing ? 3 : 0) + 0.2
}

export function figure(f: CodeFile, mode: SizeMode, importers: number): string {
  if (mode === 'lines') return compact(f.lines)
  if (mode === 'tokens') return f.tokens === null ? '' : compact(f.tokens)
  if (mode === 'imports') return importers ? `←${importers}` : ''
  return f.churn ? `${f.churn}×` : ''
}

export interface Folder {
  path: string
  name: string
  folders: Folder[]
  files: number[]
}

export function folderTree(g: CodeGraph): Folder {
  const top: Folder = { path: '', name: 'neurath', folders: [], files: [] }
  g.files.forEach((f, i) => {
    const parts = shortPath(f.path).split('/')
    let at = top
    for (const part of parts.slice(0, -1)) {
      const path = at.path ? `${at.path}/${part}` : part
      let next = at.folders.find((x) => x.path === path)
      if (!next) {
        next = { path, name: part, folders: [], files: [] }
        at.folders.push(next)
      }
      at = next
    }
    at.files.push(i)
  })
  const join = (d: Folder): Folder => {
    d.folders = d.folders.map(join)
    if (d.path && !d.files.length && d.folders.length === 1) {
      const only = d.folders[0]
      return { ...only, name: `${d.name}/${only.name}` }
    }
    return d
  }
  return join(top)
}

export function findFolder(top: Folder, path: string): Folder | null {
  if (top.path === path) return top
  for (const d of top.folders) {
    if (path === d.path || path.startsWith(`${d.path}/`)) return findFolder(d, path)
  }
  return null
}

export function trail(top: Folder, path: string): Folder[] {
  const out = [top]
  let at = top
  while (at.path !== path) {
    const next = at.folders.find((d) => path === d.path || path.startsWith(`${d.path}/`))
    if (!next) break
    out.push(next)
    at = next
  }
  return out
}

export function filesUnder(d: Folder): number[] {
  return [...d.files, ...d.folders.flatMap(filesUnder)]
}

export interface Tile {
  kind: 'file' | 'folder'
  id: number | string
  name: string
  box: Box
  depth: number
  label: boolean
  value: number
}

const HEAD = 17
const INSET = 2

export function layoutMap(top: Folder, value: (i: number) => number, w: number, h: number): Tile[] {
  const tiles: Tile[] = []
  const total = (d: Folder): number => d.files.reduce((n, i) => n + value(i), 0) + d.folders.reduce((n, x) => n + total(x), 0)
  const fill = (d: Folder, box: Box, depth: number) => {
    const items: { kind: 'file' | 'folder'; id: number | string; name: string; value: number; folder?: Folder }[] = [
      ...d.folders.map((f) => ({ kind: 'folder' as const, id: f.path, name: f.name, value: total(f), folder: f })),
      ...d.files.map((i) => ({ kind: 'file' as const, id: i, name: '', value: value(i) }))
    ].filter((x) => x.value > 0)
    items.sort((a, b) => b.value - a.value)
    for (const { item, box: b } of squarify(items, box)) {
      if (item.kind === 'file') {
        tiles.push({ kind: 'file', id: item.id, name: item.name, box: b, depth, label: b.w >= 38 && b.h >= 15, value: item.value })
        continue
      }
      const roomy = b.w >= 36 && b.h >= HEAD + 10
      tiles.push({ kind: 'folder', id: item.id, name: item.name, box: b, depth, label: roomy, value: item.value })
      const inner = roomy ? { x: b.x + INSET, y: b.y + HEAD, w: b.w - INSET * 2, h: b.h - HEAD - INSET } : { x: b.x + 1, y: b.y + 1, w: b.w - 2, h: b.h - 2 }
      if (inner.w > 2 && inner.h > 2) fill(item.folder!, inner, depth + 1)
    }
  }
  fill(top, { x: 0, y: 0, w, h }, 0)
  return tiles
}

function squarify<T extends { value: number }>(items: T[], box: Box): { item: T; box: Box }[] {
  const out: { item: T; box: Box }[] = []
  const sum = items.reduce((n, x) => n + x.value, 0)
  if (!sum || box.w <= 0 || box.h <= 0) return out
  const scale = (box.w * box.h) / sum
  let rest = { ...box }
  let i = 0
  while (i < items.length) {
    const side = Math.min(rest.w, rest.h)
    const row: T[] = [items[i]]
    let worst = worstRatio(row, side, scale)
    while (i + row.length < items.length) {
      const next = [...row, items[i + row.length]]
      const r = worstRatio(next, side, scale)
      if (r > worst) break
      row.push(items[i + row.length])
      worst = r
    }
    const area = row.reduce((n, x) => n + x.value, 0) * scale
    if (rest.w >= rest.h) {
      const cw = Math.min(rest.w, area / rest.h)
      let y = rest.y
      for (const x of row) {
        const hh = (x.value * scale) / cw
        out.push({ item: x, box: { x: rest.x, y, w: cw, h: hh } })
        y += hh
      }
      rest = { x: rest.x + cw, y: rest.y, w: rest.w - cw, h: rest.h }
    } else {
      const rh = Math.min(rest.h, area / rest.w)
      let x0 = rest.x
      for (const x of row) {
        const ww = (x.value * scale) / rh
        out.push({ item: x, box: { x: x0, y: rest.y, w: ww, h: rh } })
        x0 += ww
      }
      rest = { x: rest.x, y: rest.y + rh, w: rest.w, h: rest.h - rh }
    }
    i += row.length
  }
  return out
}

function worstRatio(row: { value: number }[], side: number, scale: number): number {
  const areas = row.map((x) => x.value * scale)
  const s = areas.reduce((a, b) => a + b, 0)
  const max = Math.max(...areas)
  const min = Math.min(...areas)
  return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min))
}

const DAY = 86_400_000

export function warmth(f: CodeFile, mode: ColourMode, maxChurn: number, now = Date.now()): number {
  if (mode === 'heat') return maxChurn > 0 ? Math.sqrt(f.churn / maxChurn) : 0
  if (!f.touched) return 0
  const days = (now - f.touched) / DAY
  return Math.max(0, 1 - Math.log2(1 + days) / Math.log2(91))
}

export const AGE_STEPS = ['today', 'this week', 'this month', '90+ days']

export function since(at: number, now = Date.now()): string {
  if (!at) return 'over 90 days ago'
  const m = Math.round((now - at) / 60_000)
  if (m < 60) return m < 1 ? 'just now' : `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}

export function worthALook(g: CodeGraph, under: number[], importers: number[], tokens = false): { title: string; why: string; items: { i: number; value: number; text: string }[] }[] {
  const top = (score: (i: number) => number, text: (i: number) => string) =>
    [...under]
      .filter((i) => score(i) > 0)
      .sort((a, b) => score(b) - score(a))
      .slice(0, 4)
      .map((i) => ({ i, value: score(i), text: text(i) }))
  return [
    { title: 'Hot this week', why: 'most commits in the last 7 days', items: top((i) => g.files[i].churn, (i) => `${g.files[i].churn}×`) },
    { title: 'Most imported', why: 'a change here reaches the most files', items: top((i) => importers[i], (i) => `←${importers[i]}`) },
    tokens
      ? { title: 'Biggest', why: 'the most ≈ Claude tokens: the costliest to read whole', items: top((i) => tokensOf(g.files[i]), (i) => compact(tokensOf(g.files[i]))) }
      : { title: 'Biggest', why: 'the most lines', items: top((i) => g.files[i].lines, (i) => compact(g.files[i].lines)) }
  ].filter((s) => s.items.length)
}
