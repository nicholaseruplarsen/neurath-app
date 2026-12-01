import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { markOpening, opening, openingLeft } from './opening'
import { followBottom, holdBy } from './scroll'
import type { Laid } from './plan'
import type { Segment } from './tool-runs'

export const lastHold: { at: number; d: number; why: string } = ((globalThis as { __lastHold?: { at: number; d: number; why: string } }).__lastHold ??= { at: 0, d: 0, why: '' })
export const FIRST_DRAWN = 12
const NEAR_ROWS = 3
const GUESS_PX = 140
const AHEAD = 2.5
const NEED = 1
const SPARE = 5
const FOCUS_MS = 2000
const MAX_MOVES = 8
const TRIM_WAIT_MS = 1000
const LIVE_TEXT = 'live-text'

type Win = { tail: true; n: number } | { tail: false; lo: number; hi: number; loName: string; hiName: string }

export function segmentIndex<T extends { item: { index?: number } }>(seg: Segment<Laid<T>>): number | undefined {
  let min: number | undefined
  const take = (r: T) => {
    const i = r.item.index
    if (i !== undefined && (min === undefined || i < min)) min = i
  }
  for (const e of seg.kind === 'one' ? [seg.row] : seg.rows) {
    if (e.kind === 'row') take(e.row)
    else for (const s of e.plan.steps) s.rows.forEach(take)
  }
  return min
}

type DrawnRow = { key: string; item: unknown; execution?: unknown; live?: boolean }

function rowsIn<T extends DrawnRow>(seg: Segment<Laid<T>>): T[] {
  const out: T[] = []
  for (const e of seg.kind === 'one' ? [seg.row] : seg.rows) {
    if (e.kind === 'row') out.push(e.row)
    else for (const s of e.plan.steps) out.push(...s.rows)
  }
  return out
}

export function sameSegment<T extends DrawnRow>(a: Segment<Laid<T>>, b: Segment<Laid<T>>): boolean {
  if (a === b) return true
  const x = rowsIn(a)
  const y = rowsIn(b)
  return x.length === y.length && x.every((r, i) => r.item === y[i].item && r.key === y[i].key && r.execution === y[i].execution && r.live === y[i].live)
}

export function segmentKey<T extends DrawnRow>(seg: Segment<Laid<T>>): string {
  if (seg.kind === 'one') return seg.row.kind === 'row' ? seg.row.row.key : `plan:${seg.row.plan.key}`
  const first = seg.rows.find((e) => e.kind === 'row')
  return `run:${first?.kind === 'row' ? first.row.key : ''}`
}

export function planSig<T>(seg: Segment<Laid<T>>): string {
  if (seg.kind !== 'one' || seg.row.kind !== 'plan') return ''
  return seg.row.plan.steps.map((s) => `${s.status}:${s.content}`).join('\n')
}

function rowOf(keys: (number | undefined)[], index: number): number {
  let at = -1
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]
    if (k === undefined) continue
    if (k > index) break
    at = i
  }
  return at
}

function innerAt(el: HTMLElement, row: HTMLElement, y: number): Element | null {
  const box = el.getBoundingClientRect()
  const hit = document.elementFromPoint(box.left + box.width / 2, y)
  const inner = hit?.closest('.t-msg, .hxl-row, [data-index]') ?? null
  return inner && inner !== row && row.contains(inner) ? inner : null
}

const LINE = 'p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, td'
const MIN_TWIN = 12
const TWIN_ROWS = 6
const lineText = (n: Element): string => (n.textContent ?? '').replace(/\s+/g, ' ').trim()

function lineAt(el: HTMLElement, row: HTMLElement, y: number): Element | null {
  const box = el.getBoundingClientRect()
  const line = document.elementFromPoint(box.left + box.width / 2, y)?.closest(LINE) ?? null
  return line && row.contains(line) ? line : null
}

function rowsAfter(pad: HTMLElement | null): HTMLElement[] | null {
  if (!pad?.parentElement) return null
  const rows: HTMLElement[] = []
  for (let n = pad.nextElementSibling; n && (n as HTMLElement).dataset.vpad !== 'bottom'; n = n.nextElementSibling) rows.push(n as HTMLElement)
  return rows
}

const floors = new WeakMap<HTMLElement, number>()
function setFloor(el: HTMLElement, px: number): void {
  const pad = el.querySelector<HTMLElement>(':scope > .t-vpad[data-vpad="bottom"]')
  const extra = Math.max(0, Math.ceil(px))
  if (!pad || (!extra && !floors.has(el))) return
  if (extra) floors.set(el, extra)
  else floors.delete(el)
  const own = pad.style.height ? parseFloat(pad.style.height) : 0
  pad.style.minHeight = extra ? `${own + extra}px` : ''
  pad.style.display = extra ? 'block' : own ? '' : 'none'
}
function fitFloor(el: HTMLElement): void {
  const extra = floors.get(el)
  if (extra) setFloor(el, Math.min(extra, el.scrollTop + el.clientHeight - (el.scrollHeight - extra)))
}

export class DrawnStore {
  id: string | null = null
  pad: HTMLElement | null = null
  keys: (number | undefined)[] = []
  names: string[] = []
  pos = { from: 0, to: 0, tail: true, total: 0 }
  private win: Win | null = null
  private tailLo: string | null = null
  private startAt: number | null = null
  private px = new Map<string, number>()
  private sum = 0
  private gap = -1
  private anchor: { key: string; at: number; node: Element | null; y: number; text: string | null; back: { key: string; y: number } | null; top?: number } | null = null
  private focus: { at: number; until: number } | null = null
  private burst = { at: 0, n: 0 }
  private edge = 'true|false'
  private listeners = new Set<() => void>()

  constructor(public pinned?: { current: boolean }) {}

  reset(id: string | null, startAt: number | null): void {
    if (this.id !== null && id !== null) markOpening()
    this.id = id
    this.startAt = startAt
    this.win = null
    this.tailLo = null
    this.px = new Map()
    this.sum = 0
    this.anchor = null
    this.focus = null
    topPads.delete(this)
    this.edge = 'true|false'
  }

  subscribe = (f: () => void) => {
    this.listeners.add(f)
    return () => void this.listeners.delete(f)
  }
  private emit() {
    for (const f of [...this.listeners]) f()
  }
  getWin = (): Win => (this.win ??= this.initial())
  getEdge = () => this.edge
  private set(win: Win) {
    this.win = win
    this.emit()
  }

  el(): HTMLElement | null {
    return this.pad?.parentElement ?? null
  }
  private keyAt(i: number): string {
    return this.names[i] ?? `~${i}`
  }
  private toWin(from: number, to: number): Win {
    const endsOnLiveRows = this.keys.slice(to - 1).every((k) => k === undefined)
    if (to >= this.keys.length || endsOnLiveRows) return { tail: true, n: this.keys.length - from }
    return { tail: false, lo: this.keys[from] ?? -1, hi: this.keys[to - 1] ?? -1, loName: this.names[from], hiName: this.names[to - 1] }
  }
  private initial(): Win {
    const at = this.startAt != null ? rowOf(this.keys, this.startAt) : -1
    if (at < 0) return { tail: true, n: FIRST_DRAWN }
    return this.toWin(Math.max(0, at - NEAR_ROWS * 4), Math.min(this.keys.length, at + NEAR_ROWS * 4 + 1))
  }
  range(): { from: number; to: number; tail: boolean } {
    const win = this.getWin()
    const total = this.keys.length
    if (win.tail) {
      let from = Math.max(0, total - win.n)
      const kept = this.tailLo !== null && this.pinned && !this.pinned.current ? this.names.indexOf(this.tailLo) : -1
      if (kept >= 0 && kept < from) {
        win.n = total - kept
        from = kept
      }
      this.tailLo = this.names[from] ?? null
      return { from, to: total, tail: true }
    }
    const lo = this.names.indexOf(win.loName)
    const hi = this.names.indexOf(win.hiName)
    const from = Math.min(total, Math.max(0, lo >= 0 ? lo : rowOf(this.keys, win.lo)))
    const to = Math.min(total, Math.max(from + 1, (hi >= from ? hi : rowOf(this.keys, win.hi)) + 1))
    return { from, to, tail: to >= total }
  }
  private guess() {
    return this.px.size ? this.sum / this.px.size : GUESS_PX
  }
  span(a: number, b: number): number {
    if (a >= b) return 0
    const g = this.guess()
    let px = 0
    for (let i = a; i < b; i++) px += this.px.get(this.keyAt(i)) ?? g
    return Math.max(0, Math.round(px - Math.max(0, this.gap)))
  }

  private rows(): HTMLElement[] | null {
    const rows = rowsAfter(this.pad)
    return rows && rows.length === this.pos.to - this.pos.from ? rows : null
  }
  private measure(rows: HTMLElement[]) {
    const gp = Math.max(0, this.gap)
    this.adoptLive()
    const boxes = rows.map((row) => row.getBoundingClientRect())
    for (let j = 0; j < rows.length; j++) {
      const r = boxes[j]
      const px = j < rows.length - 1 ? boxes[j + 1].top - r.top : r.height + gp
      const k = this.keyAt(this.pos.from + j)
      if (!(px > 0)) continue
      if (k === LIVE_TEXT) this.liveAt = this.pos.from + j
      this.sum += px - (this.px.get(k) ?? 0)
      this.px.set(k, px)
    }
  }
  private liveAt = -1
  private adoptLive() {
    const was = this.px.get(LIVE_TEXT)
    if (was === undefined || this.names.includes(LIVE_TEXT)) return
    this.px.delete(LIVE_TEXT)
    const k = this.names[this.liveAt]
    if (k && !this.px.has(k)) this.px.set(k, was)
    else this.sum -= was
  }
  private saveAnchor(el: HTMLElement, rows: HTMLElement[]) {
    const t = el.getBoundingClientRect().top
    const reading = t + el.clientHeight / 2
    this.anchor = null
    for (let j = 0; j < rows.length; j++) {
      const r = rows[j].getBoundingClientRect()
      if (r.bottom > reading || j === rows.length - 1) {
        const line = lineAt(el, rows[j], reading)
        const node = line ?? innerAt(el, rows[j], reading)
        const text = line ? lineText(line) : ''
        this.anchor = { key: this.keyAt(this.pos.from + j), at: this.pos.from + j, node, y: (node ?? rows[j]).getBoundingClientRect().top - t + el.scrollTop, text: text.length >= MIN_TWIN ? text : null, back: this.settledAbove(rows, j, t - el.scrollTop), top: el.scrollTop }
        return
      }
    }
  }
  private settledAbove(rows: HTMLElement[], j: number, top: number): { key: string; y: number } | null {
    for (let k = j; k >= 0; k--) {
      const key = this.keyAt(this.pos.from + k)
      if (key !== LIVE_TEXT && !rows[k].matches('.hxl-live') && !rows[k].querySelector('.hxl-live')) return { key, y: rows[k].getBoundingClientRect().top - top }
    }
    return null
  }
  private twin(rows: HTMLElement[], j: number, text: string, y: number, top: number, near: number): { j: number; node: Element } | null {
    const live = this.keyAt(this.pos.from + j) === LIVE_TEXT
    const order = live ? [...Array.from({ length: Math.min(j, TWIN_ROWS) }, (_, k) => j - 1 - k), j] : [j, ...rows.keys()].filter((k, i) => i === 0 || k !== j)
    for (const k of order) {
      if (k < 0 || k >= rows.length) continue
      let best: Element | null = null
      let off = Infinity
      for (const n of rows[k].querySelectorAll(LINE)) {
        if (!lineText(n).startsWith(text)) continue
        const d = Math.abs(n.getBoundingClientRect().top - top - y)
        if (d < off) [best, off] = [n, d]
      }
      if (best && (k === j || !live || off < near)) return { j: k, node: best }
    }
    return null
  }
  private hold(el: HTMLElement, rows: HTMLElement[]) {
    if (this.pinned?.current) {
      setFloor(el, 0)
      followBottom(el)
      return void (lastHold.why = 'pinned')
    }
    this.adoptLive()
    const a = this.anchor
    fitFloor(el)
    if (!a) return void (lastHold.why = 'none')
    const max = el.scrollHeight - el.clientHeight
    const clamped = a.top !== undefined && el.scrollTop < a.top - 1 && el.scrollTop >= max - 1 ? a.top - el.scrollTop : 0
    const top = el.getBoundingClientRect().top - el.scrollTop
    const keyed = rows.findIndex((_, k) => this.keyAt(this.pos.from + k) === a.key)
    const j = keyed < 0 && a.key === LIVE_TEXT && a.at >= this.pos.from && a.at < this.pos.to ? a.at - this.pos.from : keyed
    const same = keyed >= 0 && (a.node ? a.node.isConnected && rows[keyed].contains(a.node) && (!a.text || lineText(a.node).startsWith(a.text)) : a.key !== LIVE_TEXT)
    const twin = j >= 0 && a.text && (!same || a.key === LIVE_TEXT) ? this.twin(rows, j, a.text, a.y, top, el.clientHeight) : null
    const back = !twin && !same && a.back ? rows.findIndex((_, k) => this.keyAt(this.pos.from + k) === a.back!.key) : -1
    const hit = twin ?? (same ? { j: keyed, node: a.node ?? rows[keyed] } : back >= 0 ? { j: back, node: rows[back] } : null)
    if (!hit) return void (lastHold.why = 'gone')
    const y = hit.node.getBoundingClientRect().top - top
    const delta = y - (hit.j === back ? a.back!.y : a.y) + clamped
    const room = el.scrollHeight - el.clientHeight - el.scrollTop
    if (delta > room) setFloor(el, (floors.get(el) ?? 0) + delta - room)
    if (Math.abs(delta) >= 1) holdBy(el, delta)
    a.top = el.scrollTop
    a.node = hit.node === rows[hit.j] ? null : hit.node
    a.key = this.keyAt(this.pos.from + hit.j)
    a.at = this.pos.from + hit.j
    a.y = y
    if (!twin && !same) a.text = null
    a.back = this.settledAbove(rows, hit.j, top)
    lastHold.at = performance.now()
    lastHold.d = Math.round(delta)
    lastHold.why = twin ? 'twin' : same ? 'held' : 'back'
  }
  private trimLater: number | null = null
  private trimWhenIdle(): void {
    if (this.trimLater !== null) return
    const run = () => {
      this.trimLater = null
      const el = this.el()
      const rows = el && this.rows()
      if (el && rows) this.plan(el, rows, true)
    }
    this.trimLater = typeof requestIdleCallback === 'function' ? requestIdleCallback(run, { timeout: TRIM_WAIT_MS }) : window.setTimeout(run, TRIM_WAIT_MS / 4)
  }
  private plan(el: HTMLElement, rows: HTMLElement[], idle = false) {
    const p = this.pos
    const view = el.clientHeight
    if (!view || !p.total || !rows.length) return
    const box = el.getBoundingClientRect().top
    const f = this.focus
    if (f) {
      if (performance.now() > f.until) this.focus = null
      else {
        const row = f.at >= p.from && f.at < p.to ? rows[f.at - p.from].getBoundingClientRect() : null
        if (!row || row.bottom - box < 0 || row.top - box > view) return
        this.focus = null
      }
    }
    const first = rows[0].getBoundingClientRect().top - box
    const end = rows[rows.length - 1].getBoundingClientRect().bottom - box
    const short = (p.from > 0 && -first < NEED * view) || (p.to < p.total && end - view < NEED * view)
    const spare = -first > SPARE * view || end - view > SPARE * view
    if (!short && !spare) return
    if (!short && !idle) return this.trimWhenIdle()
    const g = this.guess()
    const est = (i: number) => this.px.get(this.keyAt(i)) ?? g
    const at = (y: number) => {
      if (y < first) {
        let i = p.from
        let t = first
        while (i > 0 && t > y) t -= est(--i)
        return i
      }
      if (y >= end) {
        let i = p.to - 1
        let t = end
        while (i < p.total - 1 && t < y) t += est(++i)
        return i
      }
      for (let j = 0; j < rows.length; j++) if (rows[j].getBoundingClientRect().bottom - box > y) return p.from + j
      return p.to - 1
    }
    const nf = at(-AHEAD * view)
    const nt = Math.min(p.total, at(view + AHEAD * view) + 1)
    if (nf === p.from && nt === p.to) return
    const now = performance.now()
    if (now - this.burst.at > 100) this.burst = { at: now, n: 0 }
    if (++this.burst.n > MAX_MOVES) return
    this.set(this.toWin(nf, Math.max(nf + 1, nt)))
  }

  afterDraw(): void {
    const el = this.el()
    if (el && this.gap < 0) this.gap = parseFloat(getComputedStyle(el).rowGap) || 0
    const rows = el && this.rows()
    if (el && rows) this.hold(el, rows)
    else if (el) lastHold.why = `rows ${rowsAfter(this.pad)?.length ?? -1}/${this.pos.to - this.pos.from}`
    const edge = `${this.pos.tail}|${this.pos.from === 0}`
    if (edge !== this.edge) {
      this.edge = edge
      this.emit()
    }
    if (el && rows) this.readLater()
  }
  private reading: number | null = null
  private readLater(): void {
    if (this.reading !== null) return
    const read = () => {
      this.reading = null
      const el = this.el()
      const rows = el && this.rows()
      if (!el || !rows) return
      this.measure(rows)
      this.saveAnchor(el, rows)
      this.plan(el, rows)
    }
    this.reading = opening() ? window.setTimeout(read, openingLeft()) : requestAnimationFrame(read)
  }
  resized(): void {
    const el = this.el()
    const rows = el && this.rows()
    if (el && !rows) lastHold.why = `rows ${rowsAfter(this.pad)?.length ?? -1}/${this.pos.to - this.pos.from}`
    if (!el || !rows) return
    this.hold(el, rows)
    this.measure(rows)
    this.saveAnchor(el, rows)
    this.plan(el, rows)
  }
  onScroll = (): void => {
    if (!this.pos.tail && this.pinned) this.pinned.current = false
    const el = this.el()
    if (el) fitFloor(el)
    this.readLater()
  }
  showAround = (index: number): boolean => {
    const at = rowOf(this.keys, index)
    if (at < 0) return false
    if (this.pinned) this.pinned.current = false
    this.focus = { at, until: performance.now() + FOCUS_MS }
    if (at >= this.pos.from && at < this.pos.to) return true
    this.anchor = null
    this.set(this.toWin(Math.max(0, at - NEAR_ROWS), Math.min(this.keys.length, at + NEAR_ROWS + 1)))
    return true
  }
  toLatest = (): void => {
    this.focus = null
    this.anchor = null
    this.set({ tail: true, n: FIRST_DRAWN * 2 })
  }
}

const topPads = new WeakMap<DrawnStore, { id: string | null; name: string | undefined; from: number; px: number }>()
function padAbove(s: DrawnStore, from: number): number {
  const name = s.names[from]
  const t = topPads.get(s)
  if (t && t.id === s.id && t.from === from && t.name === name) return t.px
  const px = s.span(0, from)
  topPads.set(s, { id: s.id, name, from, px })
  return px
}

export interface Drawn {
  list: DrawnStore
  tail: boolean
  atTop: boolean
  onScroll: () => void
  showAround: (index: number) => boolean
  toLatest: () => void
}

export function useDrawnWindow(id: string | null, startAt?: number | null, pinned?: { current: boolean }): Drawn {
  const store = useRef<DrawnStore | null>(null)
  const s = (store.current ??= new DrawnStore(pinned))
  s.pinned = pinned
  if (s.id !== id) s.reset(id, startAt ?? null)
  const [tail, atTop] = useSyncExternalStore(s.subscribe, s.getEdge).split('|').map((v) => v === 'true')
  return { list: s, tail, atTop, onScroll: s.onScroll, showAround: s.showAround, toLatest: s.toLatest }
}

export function useDrawnRange(s: DrawnStore, keys: (number | undefined)[], names: string[]) {
  s.keys = keys
  s.names = names
  useSyncExternalStore(s.subscribe, s.getWin)
  const { from, to, tail } = s.range()
  const total = keys.length
  s.pos = { from, to, tail, total }
  const top = padAbove(s, from)
  const bottom = s.span(to, total)
  useLayoutEffect(() => s.afterDraw(), [s, s.id, from, to, total])
  useLayoutEffect(() => {
    const el = s.el()
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => s.resized())
    for (const c of el.children) ro.observe(c)
    const mo = new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n instanceof Element) ro.observe(n)
    })
    mo.observe(el, { childList: true })
    return () => {
      ro.disconnect()
      mo.disconnect()
    }
  }, [s, s.id])
  return { from, to, top, bottom }
}
