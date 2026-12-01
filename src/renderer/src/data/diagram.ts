import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { backendPoll, usePolled } from './polled'
import { openChatAt } from './jarvis'
import { showSpeed } from './areas'
import { openSpeedChat } from './speed'
import { openTaskInPane, toggleChatInPane, type Pane } from './task-links'
import { usePersistentState } from './persist'
import type { DiagramFlow, DiagramNode, DiagramState, DiagramView } from '../../../shared/diagram'

export type { DiagramFlow, DiagramNode, DiagramState, DiagramView } from '../../../shared/diagram'

export function useDiagram() {
  return usePolled<DiagramView | null>('diagram.view', backendPoll<DiagramView | null>('diagram.view'), 3000)
}

export function diagramSummary(view: DiagramView | null): string {
  if (!view) return 'Loading…'
  const n = view.nodes
  const orch = n.filter((x) => x.kind === 'orchestrator').length
  const working = n.filter((x) => x.kind === 'task' && x.state === 'working').length
  const needs = n.filter((x) => x.state === 'needs_you').length
  return [`${orch} orchestrator${orch === 1 ? '' : 's'}`, `${working} task${working === 1 ? '' : 's'} working`, ...(needs ? [`${needs} need${needs === 1 ? 's' : ''} you`] : [])].join(' · ')
}

export const STATE_LABEL: Record<DiagramState, string> = { working: 'working', needs_you: 'needs you', idle: 'idle', done: 'done', failed: 'failed' }

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export interface Edge {
  id: string
  a: string
  b: string
  d: string
  direct: boolean
}

export interface Region {
  id: string
  box: Box
}

export interface Layout {
  mode: 'wide' | 'tall'
  scale: number
  boxes: Map<string, Box>
  edges: Edge[]
  regions: Region[]
  watch: { frame: Box; link: string } | null
  w: number
  h: number
}

export const isMeta = (n: Pick<DiagramNode, 'id'>): boolean => n.id === 'judge:speed'

const NODE_W = 168
const NODE_H = 28
const COL_GAP = 40
const ROW_GAP = 6
const colW = (depth: number) => (depth === 0 ? 84 : depth === 1 ? 92 : NODE_W)
const colX = (depth: number) => {
  let x = PAD
  for (let d = 0; d < depth; d++) x += colW(d) + COL_GAP
  return x
}
export const MIN_SCALE = 0.7
const GRID_GAP = 16
const PAD = 14
const INDENT = 18
const ROW_H = 30
const META_ROW = NODE_H + 30
const META_W = 196

function childrenOf(nodes: DiagramNode[]): Map<string, DiagramNode[]> {
  const ids = new Set(nodes.map((n) => n.id))
  const kids = new Map<string, DiagramNode[]>()
  for (const n of nodes) {
    if (!n.parent || !ids.has(n.parent)) continue
    const list = kids.get(n.parent) ?? []
    list.push(n)
    kids.set(n.parent, list)
  }
  return kids
}

export function layoutDiagram(all: DiagramNode[], flows: DiagramFlow[], width: number, height: number): Layout {
  const meta = all.filter(isMeta)
  const nodes = all.filter((n) => !isMeta(n))
  const kids = childrenOf(nodes)
  const root = nodes.find((n) => n.id === 'you')
  if (!root) return { mode: 'wide', scale: 1, boxes: new Map(), edges: [], regions: [], watch: null, w: 0, h: 0 }
  const tall = width < 560
  const laid = tall ? outline(root, kids, width, meta.length) : bestTree(root, kids, width, height, meta.length ? META_ROW : 0)
  let watch: Layout['watch'] = null
  if (tall) meta.forEach((m, i) => laid.boxes.set(m.id, { x: PAD / 2, y: PAD / 2 + i * (ROW_H + 4), w: laid.w - PAD, h: ROW_H }))
  else if (meta.length) {
    const tree = [...laid.boxes.values()]
    const frame = {
      x: Math.min(...tree.map((b) => b.x)) - 10,
      y: Math.min(...tree.map((b) => b.y)) - 10,
      w: Math.max(...tree.map((b) => b.x + b.w)) - Math.min(...tree.map((b) => b.x)) + 20,
      h: Math.max(...tree.map((b) => b.y + b.h)) - Math.min(...tree.map((b) => b.y)) + 20,
    }
    meta.forEach((m, i) => laid.boxes.set(m.id, { x: PAD + i * (META_W + GRID_GAP), y: PAD, w: META_W, h: NODE_H }))
    const cx = PAD + 24
    watch = { frame, link: `M${cx},${PAD + NODE_H} V${frame.y}` }
  }
  const edges: Edge[] = []
  for (const [parent, list] of kids) for (const k of list) {
    const a = laid.boxes.get(parent)
    const b = laid.boxes.get(k.id)
    if (a && b) edges.push({ id: `${parent}>${k.id}`, a: parent, b: k.id, d: laid.route(a, b, k.id), direct: false })
  }
  const joined = new Set(edges.map((e) => `${e.a}|${e.b}`))
  for (const f of flows) {
    if (joined.has(`${f.from}|${f.to}`) || joined.has(`${f.to}|${f.from}`)) continue
    const a = laid.boxes.get(f.from)
    const b = laid.boxes.get(f.to)
    if (!a || !b) continue
    const [p, q] = a.x <= b.x ? [f.from, f.to] : [f.to, f.from]
    joined.add(`${p}|${q}`)
    edges.push({ id: `${p}~${q}`, a: p, b: q, d: direct(laid.boxes.get(p)!, laid.boxes.get(q)!, tall), direct: true })
  }
  const regions: Region[] = []
  if (!tall)
    for (const n of nodes) {
      if (n.kind !== 'orchestrator' || !kids.get(n.id)?.length) continue
      const all = subtree(n.id, kids).map((id) => laid.boxes.get(id)).filter((b): b is Box => !!b)
      const x0 = Math.min(...all.map((b) => b.x)) - 6
      const y0 = Math.min(...all.map((b) => b.y)) - 5
      const x1 = Math.max(...all.map((b) => b.x + b.w)) + 6
      const y1 = Math.max(...all.map((b) => b.y + b.h)) + 5
      regions.push({ id: n.id, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } })
    }
  return { mode: tall ? 'tall' : 'wide', scale: tall ? 1 : Math.max(MIN_SCALE, fit(laid, width, height)), boxes: laid.boxes, edges, regions, watch, w: laid.w, h: laid.h }
}

function subtree(id: string, kids: Map<string, DiagramNode[]>): string[] {
  return [id, ...(kids.get(id) ?? []).flatMap((k) => subtree(k.id, kids))]
}

interface Laid {
  boxes: Map<string, Box>
  w: number
  h: number
  route: (a: Box, b: Box, child: string) => string
}

const fit = (t: { w: number; h: number }, width: number, height: number) => Math.min(1, width / t.w, height / t.h)

function bestTree(root: DiagramNode, kids: Map<string, DiagramNode[]>, width: number, height: number, above: number): Laid {
  const tries = [1, 2, 3, 4, 5, 6].map((cols) => tree(root, kids, cols, above))
  return tries.reduce((best, t) => (fit(t, width, height) > fit(best, width, height) + 0.01 ? t : best))
}

function tree(root: DiagramNode, kids: Map<string, DiagramNode[]>, cols: number, above: number): Laid {
  const boxes = new Map<string, Box>()
  const column = new Map<string, { col: number; x0: number; rowTop: number }>()
  let right = 0
  const place = (n: DiagramNode, depth: number, top: number): number => {
    const x = colX(depth)
    const list = kids.get(n.id) ?? []
    const branches = list.filter((k) => kids.get(k.id)?.length || k.kind === 'chat' || k.kind === 'orchestrator' || k.kind === 'jarvis')
    const leaves = list.filter((k) => !branches.includes(k))
    let y = top
    const spans: number[] = []
    for (const b of branches) {
      const h = place(b, depth + 1, y)
      spans.push(y, y + h)
      y += h + ROW_GAP
    }
    if (leaves.length) {
      const c = Math.min(cols, leaves.length)
      const x0 = colX(depth + 1)
      leaves.forEach((l, i) => {
        const col = i % c
        const row = Math.floor(i / c)
        const lx = x0 + col * (NODE_W + GRID_GAP)
        const ly = y + row * (NODE_H + ROW_GAP)
        boxes.set(l.id, { x: lx, y: ly, w: NODE_W, h: NODE_H })
        column.set(l.id, { col, x0, rowTop: ly })
        right = Math.max(right, lx + NODE_W)
      })
      const rows = Math.ceil(leaves.length / c)
      const h = rows * NODE_H + (rows - 1) * ROW_GAP
      spans.push(y, y + h)
      y += h + ROW_GAP
    }
    const used = spans.length ? y - ROW_GAP - top : NODE_H
    const mid = spans.length ? (Math.min(...spans) + Math.max(...spans)) / 2 : top + NODE_H / 2
    boxes.set(n.id, { x, y: Math.max(top, mid - NODE_H / 2), w: colW(depth), h: NODE_H })
    right = Math.max(right, x + colW(depth))
    return Math.max(used, NODE_H)
  }
  const h = place(root, 0, PAD + above)
  const route = (a: Box, b: Box, child: string): string => {
    const ax = a.x + a.w
    const ay = a.y + a.h / 2
    const by = b.y + b.h / 2
    const g = column.get(child)
    const bus = (g?.x0 ?? b.x) - COL_GAP / 2
    if (!g || g.col === 0) return `M${ax},${ay} C${bus},${ay} ${bus},${by} ${b.x},${by}`
    const gapY = g.rowTop - ROW_GAP / 2
    const gapX = b.x - GRID_GAP / 2
    return `M${ax},${ay} C${bus},${ay} ${bus},${gapY} ${bus + 12},${gapY} H${gapX - 4} Q${gapX},${gapY} ${gapX},${gapY + 4} V${by - 4} Q${gapX},${by} ${gapX + 4},${by} H${b.x}`
  }
  return { boxes, w: right + PAD, h: above + h + PAD * 2, route }
}

function outline(root: DiagramNode, kids: Map<string, DiagramNode[]>, width: number, metaRows: number): Laid {
  const boxes = new Map<string, Box>()
  let row = metaRows
  const w = Math.max(220, width - PAD)
  const place = (n: DiagramNode, depth: number) => {
    const x = PAD / 2 + depth * INDENT
    boxes.set(n.id, { x, y: PAD / 2 + row * (ROW_H + 4), w: w - x, h: ROW_H })
    row++
    for (const k of kids.get(n.id) ?? []) place(k, depth + 1)
  }
  place(root, 0)
  const route = (a: Box, b: Box): string => {
    const x = a.x + 8
    const by = b.y + b.h / 2
    return `M${x},${a.y + a.h} V${by - 5} Q${x},${by} ${x + 5},${by} H${b.x}`
  }
  return { boxes, w: w + PAD / 2, h: PAD + row * (ROW_H + 4), route }
}

function direct(a: Box, b: Box, tall: boolean): string {
  if (tall) {
    const ay = a.y + a.h / 2
    const by = b.y + b.h / 2
    const bend = Math.min(a.x, b.x) - 2
    return `M${a.x},${ay} C${bend - 10},${ay} ${bend - 10},${by} ${b.x},${by}`
  }
  const ax = a.x + a.w
  const ay = a.y + a.h / 2
  const by = b.y + b.h / 2
  const dx = Math.max(40, (b.x - ax) / 2)
  return `M${ax},${ay} C${ax + dx},${ay - 18} ${b.x - dx},${by - 18} ${b.x},${by}`
}

export function edgeOf(edges: Edge[], f: DiagramFlow): { edge: Edge; forward: boolean } | null {
  for (const e of edges) {
    if (e.a === f.from && e.b === f.to) return { edge: e, forward: true }
    if (e.a === f.to && e.b === f.from) return { edge: e, forward: false }
  }
  return null
}

export function cannotOpen(n: DiagramNode): string | null {
  return n.kind === 'you' ? 'That’s you' : null
}

export const opensBelow = (n: Pick<DiagramNode, 'kind'>): boolean => n.kind === 'jarvis' || n.kind === 'orchestrator' || n.kind === 'chat' || n.kind === 'task'

export function openNode(n: DiagramNode, pane: Pane): void {
  if (n.kind === 'jarvis' || n.kind === 'orchestrator') return openChatAt(n.id, n.kind === 'jarvis' ? 'jarvis' : n.scope, null)
  if (n.id === 'judge:speed') {
    openSpeedChat(pane).catch(() => showSpeed())
    return
  }
  if (n.id === 'judge:research') {
    window.location.hash = '/experiments'
    return
  }
  if (n.kind === 'task' || n.kind === 'chat') openTaskInPane({ id: n.id, title: n.name, cwd: n.cwd ?? '' }, false, pane)
}

export function ago(at: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(at)) / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  return `${Math.round(m / 60)}h ago`
}

export function useSize(ref: RefObject<HTMLElement | null>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return size
}

const REPLAY = 4
const REPLAY_MS = 60 * 60_000

export function usePulses(flows: DiagramFlow[] | undefined): { pulses: { key: string; flow: DiagramFlow }[]; done: (key: string) => void } {
  const seen = useRef<Set<string> | null>(null)
  const [pulses, setPulses] = useState<{ key: string; flow: DiagramFlow }[]>([])
  useEffect(() => {
    if (!flows) return
    const timers: ReturnType<typeof setTimeout>[] = []
    if (!seen.current) {
      seen.current = new Set(flows.map((f) => f.id))
      const recent = flows.filter((f) => Date.now() - Date.parse(f.at) < REPLAY_MS).slice(-REPLAY)
      recent.forEach((f, i) => timers.push(setTimeout(() => setPulses((p) => [...p, { key: `${f.id}:${Date.now()}`, flow: f }]), 300 + i * 450)))
    } else {
      const fresh = flows.filter((f) => !seen.current!.has(f.id))
      for (const f of fresh) seen.current.add(f.id)
      if (fresh.length) setPulses((p) => [...p, ...fresh.slice(-8).map((f) => ({ key: `${f.id}:${Date.now()}`, flow: f }))])
    }
    return () => timers.forEach(clearTimeout)
  }, [flows])
  const done = useCallback((key: string) => setPulses((p) => p.filter((x) => x.key !== key)), [])
  return { pulses, done }
}

export function withoutDone(nodes: DiagramNode[] | undefined): DiagramNode[] | undefined {
  if (!nodes) return nodes
  let kept = nodes
  for (;;) {
    const parents = new Set(kept.map((n) => n.parent))
    const next = kept.filter((n) => !(n.kind === 'task' && n.state === 'done' && !parents.has(n.id)))
    if (next.length === kept.length) return kept
    kept = next
  }
}

export function useLeaving(nodes: DiagramNode[] | undefined, ms: number): { node: DiagramNode; leaving: boolean }[] {
  const [gone, setGone] = useState<Map<string, { node: DiagramNode; after: string | null }>>(new Map())
  const last = useRef<DiagramNode[]>([])
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  useEffect(() => () => timers.current.forEach(clearTimeout), [])
  useEffect(() => {
    if (!nodes) return
    const ids = new Set(nodes.map((n) => n.id))
    const before = last.current
    const left = before.filter((n) => !ids.has(n.id))
    last.current = nodes
    if (!left.length) return
    setGone((g) => new Map([...g, ...left.map((n) => [n.id, { node: n, after: before[before.indexOf(n) - 1]?.id ?? null }] as const)]))
    const t = setTimeout(() => {
      timers.current.delete(t)
      setGone((g) => new Map([...g].filter(([id]) => !left.some((n) => n.id === id))))
    }, ms)
    timers.current.add(t)
  }, [nodes, ms])
  const out = (nodes ?? []).map((node) => ({ node, leaving: false }))
  for (const { node, after } of gone.values()) {
    if (out.some((x) => x.node.id === node.id)) continue
    const at = after === null ? 0 : out.findIndex((x) => x.node.id === after) + 1
    out.splice(at > 0 || after === null ? at : out.length, 0, { node, leaving: true })
  }
  return out
}

export interface DiagramCamera {
  x: number
  y: number
  k: number
  user: boolean
}

const FOOT_H = 40
export const ZOOM_MIN = 0.2
export const ZOOM_MAX = 3
const clampK = (k: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, k))

export function fitCamera(w: number, h: number, box: { w: number; h: number }): DiagramCamera {
  if (!w || !h || !box.w || !box.h) return { x: 0, y: 0, k: 1, user: false }
  const room = Math.max(40, box.h - FOOT_H)
  const k = clampK(Math.min(1, box.w / w, room / h))
  return { x: (box.w - w * k) / 2, y: Math.max(0, (room - h * k) / 2), k, user: false }
}

export function defaultCamera(w: number, h: number, box: { w: number; h: number }): DiagramCamera {
  const room = Math.max(40, box.h - FOOT_H)
  return { x: (box.w - w) / 2, y: (room - h) / 2, k: 1, user: true }
}

export const DIAGRAM_RESET_EVENT = 'neurath:diagram-reset-view'
export const DIAGRAM_VIEW_KEY = 'diagram.view'

export function openInPane(node: DiagramNode, pane: Pane): void {
  if (!opensBelow(node) && !(node.kind === 'judge' && !node.id.startsWith('judge:'))) return openNode(node, pane)
  const home = node.kind === 'jarvis' || node.kind === 'orchestrator' ? { kind: node.kind, scope: node.scope } : undefined
  toggleChatInPane({ id: node.id, title: node.doing ?? node.name, cwd: node.cwd ?? '', home }, pane)
}
export type DiagramMode = 'tree' | 'org'

export function zoomAt(c: DiagramCamera, f: number, at: { x: number; y: number }): DiagramCamera {
  const k = clampK(c.k * f)
  const r = k / c.k
  return { x: at.x - (at.x - c.x) * r, y: at.y - (at.y - c.y) * r, k, user: true }
}

export function useCamera(key: string, layout: { w: number; h: number } | null, box: { w: number; h: number }): [DiagramCamera, (c: DiagramCamera | ((c: DiagramCamera) => DiagramCamera)) => void, () => void] {
  const [saved, setSaved] = usePersistentState<DiagramCamera | null>(key, null)
  const fitted = fitCamera(layout?.w ?? 0, layout?.h ?? 0, box)
  const camera = saved?.user ? saved : fitted
  const ref = useRef(camera)
  ref.current = camera
  const set = useCallback((c: DiagramCamera | ((c: DiagramCamera) => DiagramCamera)) => setSaved(typeof c === 'function' ? c(ref.current) : c), [setSaved])
  const reset = useCallback(() => setSaved(null), [setSaved])
  return [camera, set, reset]
}

export function usePanZoom(box: RefObject<HTMLDivElement | null>, camera: DiagramCamera, setCamera: (c: DiagramCamera | ((c: DiagramCamera) => DiagramCamera)) => void, resetCamera: () => void, size: { w: number; h: number }, skip: string, ready: boolean) {
  const [easing, setEasing] = useState(false)
  const glide = () => {
    setEasing(true)
    window.setTimeout(() => setEasing(false), 320)
  }
  useEffect(() => {
    const el = box.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      setEasing(false)
      const r = el.getBoundingClientRect()
      if (e.ctrlKey || e.metaKey) setCamera((c) => zoomAt(c, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), { x: e.clientX - r.left, y: e.clientY - r.top }))
      else setCamera((c) => ({ ...c, x: c.x - e.deltaX, y: c.y - e.deltaY, user: true }))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [box, setCamera, ready])
  const drag = useRef<{ id: number; x0: number; y0: number; cx: number; cy: number; moved: boolean } | null>(null)
  const dragged = useRef(false)
  const zoomBy = (f: number) => {
    glide()
    setCamera((c) => zoomAt(c, f, { x: size.w / 2, y: size.h / 2 }))
  }
  const reset = () => {
    glide()
    resetCamera()
  }
  const reveal = (b: Box) => {
    const m = 24
    const x0 = camera.x + b.x * camera.k
    const y0 = camera.y + b.y * camera.k
    const x1 = x0 + b.w * camera.k
    const y1 = y0 + b.h * camera.k
    const room = size.h - FOOT_H
    const dx = x0 < m ? m - x0 : x1 > size.w - m ? size.w - m - x1 : 0
    const dy = y0 < m ? m - y0 : y1 > room - m ? room - m - y1 : 0
    if (!dx && !dy) return
    glide()
    setCamera((c) => ({ ...c, x: c.x + dx, y: c.y + dy, user: true }))
  }
  const handlers = {
    onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || (e.target as Element).closest(skip)) return
      drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, cx: camera.x, cy: camera.y, moved: false }
      dragged.current = false
    },
    onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => {
      const d = drag.current
      if (!d || d.id !== e.pointerId) return
      const dx = e.clientX - d.x0
      const dy = e.clientY - d.y0
      if (!d.moved && Math.hypot(dx, dy) < 4) return
      if (!d.moved) {
        d.moved = true
        e.currentTarget.setPointerCapture(e.pointerId)
        setEasing(false)
      }
      setCamera((c) => ({ ...c, x: d.cx + dx, y: d.cy + dy, user: true }))
    },
    onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (drag.current?.id !== e.pointerId) return
      dragged.current = drag.current.moved
      drag.current = null
    },
    onPointerCancel: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (drag.current?.id === e.pointerId) drag.current = null
    },
    onClickCapture: (e: ReactMouseEvent) => {
      if (!dragged.current) return
      dragged.current = false
      e.stopPropagation()
      e.preventDefault()
    }
  }
  const zoomKey = (e: ReactKeyboardEvent): boolean => {
    if (!(e.metaKey || e.ctrlKey)) return false
    if (e.key === '=' || e.key === '+') zoomBy(1.25)
    else if (e.key === '-' || e.key === '_') zoomBy(0.8)
    else if (e.key === '0') reset()
    else return false
    e.preventDefault()
    e.stopPropagation()
    return true
  }
  return { easing, handlers, zoomBy, reset, reveal, zoomKey, isDragging: () => !!drag.current?.moved }
}
