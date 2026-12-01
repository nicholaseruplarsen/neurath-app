import { readFile, stat } from 'node:fs/promises'
import { gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import { dirname, isAbsolute, resolve } from 'node:path'
import type { SyncSource, SyncSpot } from '../shared/tex'

const unzip = promisify(gunzip)

interface Rec {
  page: number
  kind: string
  tag: number
  line: number
  x: number
  y: number
  w: number
  h: number
  d: number
  box: number
}

export interface SyncMap {
  inputs: Map<number, string>
  recs: Rec[]
}

const BOX = /^([[(hvxkg$])(\d+),(-?\d+)(?:,-?\d+)?:(-?\d+),(-?\d+)(?::(-?\d+)(?:,(-?\d+),(-?\d+))?)?/

export function parseSynctex(text: string, root: string): SyncMap {
  const inputs = new Map<number, string>()
  const recs: Rec[] = []
  let unit = 1
  let mag = 1000
  let ox = 0
  let oy = 0
  let page = 0
  const open: number[] = []
  let content = false
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd()
    if (line.startsWith('Input:')) {
      const m = /^Input:(\d+):(.*)$/.exec(line)
      if (m && m[2]) inputs.set(Number(m[1]), isAbsolute(m[2]) ? resolve(m[2]) : resolve(dirname(root), m[2]))
      continue
    }
    if (!content) {
      if (line.startsWith('Unit:')) unit = Number(line.slice(5)) || 1
      else if (line.startsWith('Magnification:')) mag = Number(line.slice(14)) || 1000
      else if (line.startsWith('X Offset:')) ox = Number(line.slice(9)) || 0
      else if (line.startsWith('Y Offset:')) oy = Number(line.slice(9)) || 0
      else if (line.startsWith('Content:')) content = true
      continue
    }
    if (line.startsWith('Postamble:')) break
    const c = line[0]
    if (c === '{') {
      page = Number(line.slice(1)) || page + 1
      open.length = 0
    } else if (c === ']' || c === ')') open.pop()
    else {
      const m = BOX.exec(line)
      if (!m) continue
      const s = (unit * mag) / 1000 / 65781.76
      const r: Rec = {
        page,
        kind: m[1],
        tag: Number(m[2]),
        line: Number(m[3]),
        x: (Number(m[4]) + ox) * s,
        y: (Number(m[5]) + oy) * s,
        w: m[6] ? Number(m[6]) * s : 0,
        h: m[7] ? Number(m[7]) * s : 0,
        d: m[8] ? Number(m[8]) * s : 0,
        box: -1
      }
      for (let i = open.length - 1; i >= 0; i--) {
        if (recs[open[i]].kind === '(') {
          r.box = open[i]
          break
        }
      }
      recs.push(r)
      if (c === '[' || c === '(') open.push(recs.length - 1)
    }
  }
  return { inputs, recs }
}

const POINT = new Set(['x', 'k', 'g', '$', 'h'])

export function forward(map: SyncMap, file: string, line: number): SyncSpot | null {
  const want = resolve(file)
  const tags = new Set([...map.inputs].filter(([, p]) => p === want).map(([t]) => t))
  if (!tags.size) return null
  const mine = map.recs.filter((r) => tags.has(r.tag))
  const points = mine.filter((r) => POINT.has(r.kind))
  const cands = points.length ? points : mine.filter((r) => r.kind === '(')
  if (!cands.length) return null
  let best = Infinity
  for (const r of cands) if (r.line >= line && r.line < best) best = r.line
  if (best === Infinity) best = Math.max(...cands.map((r) => r.line))
  const hits = cands.filter((r) => r.line === best)
  const page = hits[0].page
  let left = Infinity
  let right = -Infinity
  let top = Infinity
  let bottom = -Infinity
  for (const r of hits) {
    if (r.page !== page || Math.abs(r.y - hits[0].y) > 100) continue
    const own = r.kind === '(' ? r : r.box >= 0 ? map.recs[r.box] : null
    const b = own && (own.kind === r.kind || own.h + own.d <= 40) ? own : null
    const x0 = b ? b.x : r.x
    const x1 = b ? b.x + b.w : r.x + Math.max(r.w, 10)
    left = Math.min(left, x0)
    right = Math.max(right, x1)
    top = Math.min(top, b ? b.y - Math.max(b.h, 6) : r.y - 10)
    bottom = Math.max(bottom, b ? b.y + b.d : r.y)
  }
  return { page, x: left, y: bottom, w: right - left, h: bottom - top, line: best }
}

export function backward(map: SyncMap, page: number, x: number, y: number): SyncSource | null {
  const boxes: number[] = []
  map.recs.forEach((r, i) => {
    if (r.page === page && r.kind === '(' && r.w > 0) boxes.push(i)
  })
  if (!boxes.length) return null
  const inside = boxes.filter((i) => {
    const b = map.recs[i]
    return x >= b.x && x <= b.x + b.w && y >= b.y - Math.max(b.h, 6) - 1 && y <= b.y + b.d + 1
  })
  const area = (i: number) => map.recs[i].w * (map.recs[i].h + map.recs[i].d + 1)
  let box: number
  if (inside.length) box = inside.reduce((a, b) => (area(b) < area(a) ? b : a))
  else {
    const dist = (i: number) => {
      const b = map.recs[i]
      const dy = y < b.y - b.h ? b.y - b.h - y : y > b.y + b.d ? y - b.y - b.d : 0
      const dx = x < b.x ? b.x - x : x > b.x + b.w ? x - b.x - b.w : 0
      return dy * 4 + dx
    }
    box = boxes.reduce((a, b) => (dist(b) < dist(a) ? b : a))
  }
  const pts = map.recs.filter((r) => r.box === box && POINT.has(r.kind) && map.inputs.has(r.tag))
  const before = pts.filter((r) => r.x <= x)
  const pick = before.length ? before.reduce((a, b) => (b.x >= a.x ? b : a)) : pts[0] ?? map.recs[box]
  const file = map.inputs.get(pick.tag)
  return file ? { file, line: pick.line } : null
}

const cache = new Map<string, { mtime: number; map: SyncMap }>()

export async function loadSynctex(path: string, root: string): Promise<SyncMap | null> {
  const st = await stat(path).catch(() => null)
  if (!st) return null
  const had = cache.get(path)
  if (had && had.mtime === st.mtimeMs) return had.map
  const map = parseSynctex((await unzip(await readFile(path))).toString('utf8'), root)
  cache.set(path, { mtime: st.mtimeMs, map })
  if (cache.size > 8) cache.delete(cache.keys().next().value!)
  return map
}
