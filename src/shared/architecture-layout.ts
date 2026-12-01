import type { ArchNodeId } from './architecture'
import { BLOCK, ISO_DX, ISO_DY, flatLegs, legs, longestSegment, offsetPolyline, pointAt, rectPoly, route, silhouette, toScreen, trimEnds, type Cell, type Pt } from './isometric'

export type ArchMode = 'flat' | 'iso'
export const ARCH_MODES: { id: ArchMode; label: string; title: string }[] = [
  { id: 'flat', label: '2D', title: 'Flat, seen from above' },
  { id: 'iso', label: '3D', title: 'Isometric, like a factory floor' }
]

export interface RouteSpec {
  via?: Cell[]
  flip?: boolean[]
  lane?: number
  at?: number
  out?: Cell
  in?: Cell
}

export const FLAT_UNIT = 24
export const FLAT_BLOCK = { w: 148, h: 52 }
const FLAT_BIG: Partial<Record<ArchNodeId, { w: number; h: number }>> = { mac: { w: 312, h: 52 }, devbox: { w: 312, h: 100 } }
export const flatSize = (id: string): { w: number; h: number } => (FLAT_BIG as Record<string, { w: number; h: number }>)[id] ?? FLAT_BLOCK

const ISO_CELLS: Record<ArchNodeId, Cell> = {
  you: [0, 12],
  window: [8, 20],
  mac: [16, 12],
  devbox: [24, 20],
  runner: [32, 12],
  claude: [40, 20],
  model: [48, 12],
  mirror: [8, 4],
  trace: [16, 4],
  github: [16, -4],
  acp: [40, 4],
  compute: [32, -2],
  r2: [40, -4],
  tools: [48, 28],
  mcp: [32, 28],
  board: [24, 36],
  kb: [32, 40],
  phone: [0, 32],
  cloudflare: [8, 40],
  phonesrv: [16, 32],
  push: [0, 44]
}

const FLAT_CELLS: Record<ArchNodeId, Cell> = {
  mirror: [11, 0],
  you: [-5, 7],
  window: [11, 7],
  github: [37, 7],
  trace: [-5, 14],
  mac: [11, 14],
  r2: [37, 16],
  phonesrv: [-5, 25],
  devbox: [11, 25],
  compute: [37, 25.7],
  cloudflare: [-5, 32],
  runner: [11, 34],
  acp: [24, 34],
  board: [37, 34],
  phone: [-5, 39],
  claude: [11, 41],
  mcp: [24, 41],
  kb: [37, 41],
  push: [-5, 46],
  model: [11, 48],
  tools: [37, 48]
}

export const ARCH_ROUTES: Record<ArchMode, Record<string, RouteSpec>> = {
  iso: {
    'send-mac': { lane: -13 },
    poll: { lane: -13 },
    relay: { lane: 12, at: 0.8 },
    'link-out': { lane: -12, at: 0.22 },
    'link-back': { via: [[20, 24], [16, 20]], lane: -10 },
    reply: { lane: 10 },
    github: { flip: [true], lane: -8 },
    compute: { flip: [true], lane: 8 },
    r2: { flip: [true], lane: 0 },
    kb: { flip: [true], lane: 8 },
    board: { lane: -8 }
  },
  flat: {
    'send-mac': { out: [-1.5, 0], in: [-1.5, 0], at: 0.3 },
    poll: { out: [1.5, 0], in: [1.5, 0], at: 0.3 },
    relay: { out: [-5, 0], in: [-5, 0], at: 0.5 },
    'link-back': { out: [5, 0], in: [5, 0], at: 0.22 },
    'link-out': { at: 0.78 },
    reply: { out: [0, -1.7], via: [[20, 23.3], [20, 7.5]], in: [0, 0.5] },
    github: { out: [0, -0.9], via: [[26, 24.1], [26, 7]], at: 0.62 },
    r2: { out: [0, -0.1], via: [[28, 24.9], [28, 16]], at: 0.6 },
    compute: { out: [0, 0.7], at: 0.72 },
    board: { out: [0, 1.6], via: [[32.5, 26.6], [32.5, 33.6]], in: [0, -0.4], at: 0.85 },
    kb: { out: [5.5, 0], via: [[16.5, 29], [41.5, 29], [41.5, 41]] },
    'mcp-backend': { out: [0, -0.8], via: [[30, 40.2], [30, 30.5], [14, 30.5]], in: [3, 0] },
    'mcp-board': { out: [0, -0.1], via: [[31.5, 40.9], [31.5, 34.6]], in: [0, 0.6] },
    'mcp-kb': { out: [0, 0.7], in: [0, 0.7] },
    mcp: { out: [0, -0.6], in: [0, -0.6] },
    tools: { out: [0, 0.6], via: [[17, 41.6], [17, 45], [37, 45]] },
    push: { out: [0, 1.6], via: [[1.5, 26.6], [1.5, 46]] },
    merge: { via: [[37, 0]] }
  }

}

const MARGIN = 40
const TOP = 96

interface Geometry {
  cells: Record<ArchNodeId, Cell>
  origin: Pt
  w: number
  h: number
  at: (c: Cell) => Pt
}

function geometry(mode: ArchMode): Geometry {
  const cells = mode === 'flat' ? FLAT_CELLS : ISO_CELLS
  const list = Object.values(cells) as Cell[]
  const minC = Math.min(...list.map((c) => c[0]))
  const maxC = Math.max(...list.map((c) => c[0]))
  const rows = [...list.map((c) => c[1]), ...Object.values(ARCH_ROUTES[mode]).flatMap((s) => (s.via ?? []).map((v) => v[1]))]
  const minR = Math.min(...rows)
  const maxR = Math.max(...rows)
  if (mode === 'flat') {
    const boxes = Object.entries(cells).map(([id, [c, r]]) => ({ ...flatSize(id), x: c * FLAT_UNIT, y: r * FLAT_UNIT }))
    const vias = Object.values(ARCH_ROUTES.flat).flatMap((r) => r.via ?? [])
    const x0 = Math.min(...vias.map((v) => v[0] * FLAT_UNIT), ...boxes.map((b) => b.x - b.w / 2))
    const x1 = Math.max(...vias.map((v) => v[0] * FLAT_UNIT), ...boxes.map((b) => b.x + b.w / 2))
    const y0 = Math.min(minR * FLAT_UNIT, ...boxes.map((b) => b.y - b.h / 2))
    const y1 = Math.max(maxR * FLAT_UNIT, ...boxes.map((b) => b.y + b.h / 2))
    const origin = { x: MARGIN - x0, y: TOP - y0 }
    return { cells, origin, w: Math.round(x1 - x0 + 2 * MARGIN), h: Math.round(y1 - y0 + TOP + MARGIN), at: ([c, r]) => ({ x: origin.x + c * FLAT_UNIT, y: origin.y + r * FLAT_UNIT }) }
  }
  const origin = { x: MARGIN + BLOCK.a - minC * ISO_DX, y: TOP + BLOCK.b - minR * ISO_DY }
  return { cells, origin, w: Math.round((maxC - minC) * ISO_DX + 2 * (MARGIN + BLOCK.a)), h: Math.round((maxR - minR) * ISO_DY + TOP + MARGIN + 2 * BLOCK.b + BLOCK.h), at: (c) => toScreen(c, origin) }
}

export const GEOMETRY: Record<ArchMode, Geometry> = { flat: geometry('flat'), iso: geometry('iso') }
export const ARCH_CELLS = ISO_CELLS

const cellOf = (mode: ArchMode, id: string): Cell | undefined => (GEOMETRY[mode].cells as Record<string, Cell>)[id]
export const cellPoint = (mode: ArchMode, id: string): Pt => GEOMETRY[mode].at(cellOf(mode, id) ?? [0, 0])
export const blockPoly = (mode: ArchMode, id: string, pad = 0): Pt[] => (mode === 'flat' ? rectPoly(cellPoint(mode, id), flatSize(id).w, flatSize(id).h, pad) : silhouette(cellPoint(mode, id), pad))

export interface Belt {
  pts: Pt[]
  mid: Pt
  angle: number
}

const plus = (c: Cell, d?: Cell): Cell => (d ? [c[0] + d[0], c[1] + d[1]] : c)

export function beltOf(mode: ArchMode, from: string, to: string, spec: RouteSpec = {}, gapStart = 6, gapEnd = 12): Belt | null {
  const a = cellOf(mode, from)
  const b = cellOf(mode, to)
  if (!a || !b) return null
  const g = GEOMETRY[mode]
  const raw = route([plus(a, spec.out), ...(spec.via ?? []), plus(b, spec.in)], spec.flip, mode === 'flat' ? flatLegs : legs).map(g.at)
  const pts = trimEnds(offsetPolyline(raw, spec.lane ?? 0), blockPoly(mode, from), blockPoly(mode, to), gapStart, gapEnd)
  if (spec.at !== undefined) {
    const p = pointAt(pts, spec.at)
    return { pts, mid: { x: p.x, y: p.y }, angle: p.angle }
  }
  const seg = longestSegment(pts)
  return { pts, mid: { x: (seg.a.x + seg.b.x) / 2, y: (seg.a.y + seg.b.y) / 2 }, angle: (Math.atan2(seg.b.y - seg.a.y, seg.b.x - seg.a.x) * 180) / Math.PI }
}

export const beltsOf = (mode: ArchMode, edges: readonly { id: string; from: string; to: string }[]): Map<string, Belt | null> => new Map(edges.map((e) => [e.id, beltOf(mode, e.from, e.to, ARCH_ROUTES[mode][e.id])]))
