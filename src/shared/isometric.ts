export type Cell = readonly [number, number]
export type Pt = { x: number; y: number }

export const ISO_DX = 27
export const ISO_DY = ISO_DX * Math.tan(Math.PI / 6)
export const BLOCK = { a: 68, b: 68 * Math.tan(Math.PI / 6), h: 15 }

export const toScreen = ([c, r]: Cell, origin: Pt = { x: 0, y: 0 }): Pt => ({ x: origin.x + c * ISO_DX, y: origin.y + r * ISO_DY })

const sign = (n: number) => (n > 0 ? 1 : n < 0 ? -1 : 0)

export function legs(from: Cell, to: Cell, flip = false): Cell[] {
  const dc = to[0] - from[0]
  const dr = to[1] - from[1]
  if ((dc + dr) % 2 !== 0) throw new Error(`cells ${from} and ${to} aren’t on the same isometric lattice`)
  if (dc === 0 || Math.abs(dc) === Math.abs(dr)) return [from, to]
  if (Math.abs(dr) > Math.abs(dc)) {
    const diag: Cell = [from[0] + dc, from[1] + sign(dr) * Math.abs(dc)]
    const vert: Cell = [from[0], to[1] - sign(dr) * Math.abs(dc)]
    return [from, flip ? vert : diag, to]
  }
  const sx = sign(dc)
  const down = (Math.abs(dc) + dr) / 2
  const up = (Math.abs(dc) - dr) / 2
  return [from, flip ? [from[0] + sx * up, from[1] - up] : [from[0] + sx * down, from[1] + down], to]
}

export function flatLegs(from: Cell, to: Cell, flip = false): Cell[] {
  if (from[0] === to[0] || from[1] === to[1]) return [from, to]
  return [from, flip ? [from[0], to[1]] : [to[0], from[1]], to]
}

export function route(cells: Cell[], flips: boolean[] = [], leg: (a: Cell, b: Cell, flip?: boolean) => Cell[] = legs): Cell[] {
  const out: Cell[] = [cells[0]]
  for (let i = 1; i < cells.length; i++) out.push(...leg(cells[i - 1], cells[i], flips[i - 1]).slice(1))
  return out.filter((c, i) => i === 0 || i === out.length - 1 || !collinear(out[i - 1], c, out[i + 1]))
}

function collinear(a: Cell, b: Cell, c: Cell): boolean {
  return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) === 0
}

export function silhouette(center: Pt, pad = 0): Pt[] {
  const { a, b, h } = BLOCK
  const k = 1 + pad / a
  return [
    { x: -a * k, y: 0 },
    { x: 0, y: -b * k },
    { x: a * k, y: 0 },
    { x: a * k, y: h + pad },
    { x: 0, y: b * k + h + pad },
    { x: -a * k, y: h + pad }
  ].map((p) => ({ x: center.x + p.x, y: center.y + p.y }))
}

export function exitDistance(center: Pt, dir: Pt, poly: Pt[]): number {
  let best = 0
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]
    const q = poly[(i + 1) % poly.length]
    const ex = q.x - p.x
    const ey = q.y - p.y
    const den = dir.x * ey - dir.y * ex
    if (Math.abs(den) < 1e-9) continue
    const t = ((p.x - center.x) * ey - (p.y - center.y) * ex) / den
    const u = ((p.x - center.x) * dir.y - (p.y - center.y) * dir.x) / den
    if (t > 0 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.max(best, t)
  }
  return best
}

const unit = (a: Pt, b: Pt): Pt => {
  const l = Math.hypot(b.x - a.x, b.y - a.y) || 1
  return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }
}

export function offsetPolyline(pts: Pt[], d: number): Pt[] {
  if (!d || pts.length < 2) return pts
  const normal = (a: Pt, b: Pt): Pt => {
    const u = unit(a, b)
    return { x: -u.y, y: u.x }
  }
  return pts.map((p, i) => {
    const n1 = i > 0 ? normal(pts[i - 1], p) : normal(p, pts[i + 1])
    const n2 = i < pts.length - 1 ? normal(p, pts[i + 1]) : n1
    const m = { x: n1.x + n2.x, y: n1.y + n2.y }
    const ml = Math.hypot(m.x, m.y) || 1
    const cos = (m.x / ml) * n1.x + (m.y / ml) * n1.y || 1
    return { x: p.x + (m.x / ml) * (d / cos), y: p.y + (m.y / ml) * (d / cos) }
  })
}

export function rectPoly(center: Pt, w: number, h: number, pad = 0): Pt[] {
  const x0 = center.x - w / 2 - pad
  const x1 = center.x + w / 2 + pad
  const y0 = center.y - h / 2 - pad
  const y1 = center.y + h / 2 + pad
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 }
  ]
}

export function trimEnds(pts: Pt[], from: Pt[], to: Pt[], gapStart: number, gapEnd: number): Pt[] {
  if (pts.length < 2) return pts
  const out = pts.map((p) => ({ ...p }))
  const d0 = unit(out[0], out[1])
  const s = exitDistance(out[0], d0, from) + gapStart
  out[0] = { x: out[0].x + d0.x * s, y: out[0].y + d0.y * s }
  const n = out.length - 1
  const d1 = unit(out[n], out[n - 1])
  const e = exitDistance(out[n], d1, to) + gapEnd
  out[n] = { x: out[n].x + d1.x * e, y: out[n].y + d1.y * e }
  return out
}

export function lengths(pts: Pt[]): number[] {
  const out = [0]
  for (let i = 1; i < pts.length; i++) out.push(out[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y))
  return out
}

export function pointAt(pts: Pt[], t: number): Pt & { angle: number } {
  const ls = lengths(pts)
  const total = ls[ls.length - 1]
  const at = Math.max(0, Math.min(1, t)) * total
  for (let i = 1; i < pts.length; i++) {
    if (at <= ls[i] || i === pts.length - 1) {
      const seg = ls[i] - ls[i - 1] || 1
      const k = (at - ls[i - 1]) / seg
      const a = pts[i - 1]
      const b = pts[i]
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI }
    }
  }
  return { ...pts[0], angle: 0 }
}

export function longestSegment(pts: Pt[]): { a: Pt; b: Pt; length: number } {
  let best = { a: pts[0], b: pts[pts.length - 1], length: 0 }
  for (let i = 1; i < pts.length; i++) {
    const length = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)
    if (length > best.length) best = { a: pts[i - 1], b: pts[i], length }
  }
  return best
}

export function shorten(pts: Pt[], d: number): Pt[] {
  if (pts.length < 2 || d <= 0) return pts
  const n = pts.length - 1
  const u = unit(pts[n - 1], pts[n])
  return [...pts.slice(0, n), { x: pts[n].x - u.x * d, y: pts[n].y - u.y * d }]
}

export const pathOf =(pts: Pt[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')

export function arrowHead(pts: Pt[], size = 10): string {
  const n = pts.length - 1
  const d = unit(pts[n - 1], pts[n])
  const tip = pts[n]
  const base = { x: tip.x - d.x * size, y: tip.y - d.y * size }
  const w = size * 0.55
  return `M${tip.x.toFixed(1)},${tip.y.toFixed(1)} L${(base.x - d.y * w).toFixed(1)},${(base.y + d.x * w).toFixed(1)} L${(base.x + d.y * w).toFixed(1)},${(base.y - d.x * w).toFixed(1)} Z`
}

export function speedT(ms: number | null | undefined, fast = 50, slow = 5000): number | null {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return null
  const t = (Math.log10(Math.max(ms, 0.01)) - Math.log10(fast)) / (Math.log10(slow) - Math.log10(fast))
  return Math.max(0, Math.min(1, t))
}

export function speedColor(t: number | null): string {
  if (t === null) return 'var(--text-faint)'
  if (t <= 0.5) return `color-mix(in oklch, var(--warning) ${Math.round(t * 200)}%, var(--success))`
  return `color-mix(in oklch, var(--danger) ${Math.round((t - 0.5) * 200)}%, var(--warning))`
}

export function travelMs(ms: number): number {
  return Math.round(1500 + 1800 * Math.log10(1 + Math.max(0, ms) / 10))
}
