import { useLayoutEffect, useRef, type UIEvent } from 'react'
import { journalMark } from './journal'
import { opening } from './opening'
import { followMove } from './follow-move'
import { glideMoved } from './scroll-glide'
import { moduleCopy } from './module-copy'
import { anchorDue, firstBelow } from './scroll-anchor'

let lastInput = 0
const inComposer = (t: EventTarget | null): boolean => t instanceof Element && !!t.closest('textarea, input, [contenteditable="true"], .hxl-composer')
const onInput = (e: Event): void => {
  if ((e.type === 'keydown' || e.type === 'pointerdown') && inComposer(e.target)) return
  lastInput = performance.now()
}
const INPUTS = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const
for (const type of INPUTS) window.addEventListener(type, onInput, { capture: true, passive: true })
moduleCopy('scroll').onReplace(() => {
  for (const type of INPUTS) window.removeEventListener(type, onInput, { capture: true })
  if (batch) cancelAnimationFrame(batch)
  if (saveFrame) cancelAnimationFrame(saveFrame)
})
const movedByHand = (): boolean => performance.now() - lastInput < 1000

const GLIDE_TAU_MS = 70
const SENT_HOLD_MS = 30_000
const glides = new WeakMap<HTMLElement, { frame: number; since: number }>()
const sent = new WeakMap<HTMLElement, { at: number; live: Set<Element> }>()
const liveRows = (el: HTMLElement): Element[] => [...el.querySelectorAll('.hxl-live')]
export function noteSent(el: HTMLElement | null): void {
  if (!el) return
  stopGlide(el)
  sent.set(el, { at: performance.now(), live: new Set(liveRows(el)) })
}
function waitingForReply(el: HTMLElement): boolean {
  const s = sent.get(el)
  if (!s) return false
  if (performance.now() - s.at < SENT_HOLD_MS && lastInput <= s.at && liveRows(el).every((r) => s.live.has(r))) return true
  sent.delete(el)
  return false
}
export const gliding = (el: HTMLElement): boolean => glides.has(el)
const reduced = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
function stopGlide(el: HTMLElement): void {
  const g = glides.get(el)
  if (g) cancelAnimationFrame(g.frame)
  glides.delete(el)
}
const queued = new Set<HTMLElement>()
let batch = 0
export function followBottom(el: HTMLElement): void {
  if (!opening()) return follow([el])
  queued.add(el)
  if (!batch) batch = requestAnimationFrame(flushFollow)
}
function flushFollow(): void {
  batch = 0
  const els = [...queued]
  queued.clear()
  follow(els)
}
function follow(els: HTMLElement[]): void {
  const quick = reduced() || opening() || document.hidden
  const heights = els.map((el) => (el.isConnected ? el.scrollHeight : 0))
  const moves = els.map((el, i) => (heights[i] ? followMove({ scrollHeight: heights[i], clientHeight: el.clientHeight, scrollTop: el.scrollTop, gliding: glides.has(el), quick }) : 'stay'))
  els.forEach((el, i) => {
    const move = moves[i] === 'glide' && waitingForReply(el) ? 'jump' : moves[i]
    if (move === 'jump') el.scrollTop = heights[i]
    else if (move === 'glide') glide(el)
  })
}
function glide(el: HTMLElement): void {
  const g = { frame: 0, since: performance.now() }
  glides.set(el, g)
  let last = g.since
  const step = (now: number): void => {
    if (glides.get(el) !== g) return
    if (!el.isConnected || lastInput > g.since) return stopGlide(el)
    const left = el.scrollHeight - el.clientHeight - el.scrollTop
    if (left <= 0.5) return stopGlide(el)
    if (left <= 2 || left > el.clientHeight * 1.5) {
      el.scrollTop = el.scrollHeight
      return stopGlide(el)
    }
    const dt = Math.min(48, Math.max(1, now - last))
    last = now
    const was = el.scrollTop
    el.scrollTop += Math.min(left, Math.max(1, left * (1 - Math.exp(-dt / GLIDE_TAU_MS))))
    if (!glideMoved(was, el.scrollTop)) return stopGlide(el)
    g.frame = requestAnimationFrame(step)
  }
  g.frame = requestAnimationFrame(step)
}

const held = new WeakMap<HTMLElement, number>()
export function holdBy(el: HTMLElement, delta: number): void {
  el.scrollTop += delta
  held.set(el, el.scrollTop)
}
function ownHold(el: HTMLElement): boolean {
  const at = held.get(el)
  held.delete(el)
  return at !== undefined && Math.abs(el.scrollTop - at) < 1
}

const goingDown = new WeakMap<HTMLElement, number>()
export function holdToBottom(el: HTMLElement): void {
  goingDown.set(el, performance.now())
  const land = (): void => {
    if (stillGoingDown(el) && el.scrollHeight - el.scrollTop - el.clientHeight > 4) el.scrollTop = el.scrollHeight
  }
  el.addEventListener('scrollend', land, { once: true })
  window.setTimeout(land, 900)
}
function stillGoingDown(el: HTMLElement): boolean {
  const since = goingDown.get(el)
  if (since === undefined) return false
  if (lastInput > since || performance.now() - since > 3000) {
    goingDown.delete(el)
    return false
  }
  return true
}

let lastNote = 0
function noteKeptAtBottom(key: string, away: number): void {
  const now = Date.now()
  if (now - lastNote < 5000) return
  lastNote = now
  journalMark({ t: now, k: 'h', a: 'left-bottom', s: key, m: `A chat at the bottom moved ${Math.round(away)} px up without input; put back at the bottom` })
}

interface Position {
  top: number
  left: number
  pinned?: boolean
  anchor?: { index: string; offset: number }
}

function anchorOf(el: HTMLElement): Position['anchor'] {
  const top = el.getBoundingClientRect().top
  const rows = [...el.querySelectorAll<HTMLElement>('[data-index]')].filter((row) => !row.parentElement?.closest('[data-index]'))
  const row = rows[firstBelow(rows.length, (i) => rows[i].getBoundingClientRect().bottom, top)]
  return row && { index: row.dataset.index!, offset: Math.round(row.getBoundingClientRect().top - top) }
}

const saves = new Map<HTMLElement, { run: (final: boolean) => void; final: boolean }>()
let saveFrame = 0
function queueSave(el: HTMLElement, run: (final: boolean) => void, final: boolean): void {
  const was = saves.get(el)
  saves.set(el, { run, final: final || !!was?.final })
  if (!saveFrame) saveFrame = requestAnimationFrame(flushSaves)
}
function flushSaves(): void {
  saveFrame = 0
  const due = [...saves]
  saves.clear()
  for (const [el, s] of due) if (el.isConnected) s.run(s.final)
}

export function useScrollMemory(key: string, ready = true, follow = false, anchor = false) {
  const ref = useRef<HTMLDivElement>(null)
  const pinned = useRef(follow)
  const restored = useRef<string | null>(null)
  const lastTop = useRef(0)
  const kept = useRef<{ at: number; anchor: Position['anchor'] } | null>(null)
  const storageKey = `neurath.scroll.${key}`
  useLayoutEffect(() => {
    const el = ref.current
    if (!ready || !el) return
    if (restored.current !== storageKey) {
      restored.current = storageKey
      pinned.current = follow
      try {
        const p = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as Position | null
        if (p && Number.isFinite(p.top) && Number.isFinite(p.left)) {
          el.scrollTop = p.top
          el.scrollLeft = p.left
          pinned.current = follow && p.pinned === true
          if (anchor && p.anchor && !pinned.current) holdAnchor(el, p.anchor)
        }
      } catch { }
      if (follow && pinned.current) el.scrollTop = el.scrollHeight
    } else if (follow && pinned.current && typeof ResizeObserver === 'undefined') el.scrollTop = el.scrollHeight
  })
  const hasRef = !!ref.current
  useLayoutEffect(() => {
    const el = ref.current
    if (!follow || !ready || !el || typeof ResizeObserver === 'undefined') return
    const stick = () => {
      if (pinned.current) followBottom(el)
    }
    const ro = new ResizeObserver(stick)
    ro.observe(el)
    for (const c of el.children) ro.observe(c)
    const mo = new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n instanceof Element) ro.observe(n)
    })
    mo.observe(el, { childList: true })
    const up = (e: WheelEvent) => {
      if (e.deltaY < 0) pinned.current = false
    }
    let touchY = 0
    const touch = (e: TouchEvent) => (touchY = e.touches[0]?.clientY ?? 0)
    const drag = (e: TouchEvent) => {
      if ((e.touches[0]?.clientY ?? 0) > touchY + 2) pinned.current = false
    }
    el.addEventListener('wheel', up, { passive: true })
    el.addEventListener('touchstart', touch, { passive: true })
    el.addEventListener('touchmove', drag, { passive: true })
    return () => {
      ro.disconnect()
      mo.disconnect()
      el.removeEventListener('wheel', up)
      el.removeEventListener('touchstart', touch)
      el.removeEventListener('touchmove', drag)
    }
  }, [follow, ready, hasRef])
  const anchorNow = (el: HTMLElement, final: boolean): Position['anchor'] => {
    const now = performance.now()
    if (!anchorDue(kept.current?.at, now, final)) return kept.current?.anchor
    kept.current = { at: now, anchor: anchorOf(el) }
    return kept.current.anchor
  }
  const save = (el: HTMLElement, final = true) => {
    const position: Position = { top: el.scrollTop, left: el.scrollLeft, pinned: pinned.current, ...(anchor && !pinned.current ? { anchor: anchorNow(el, final) } : {}) }
    try { localStorage.setItem(storageKey, JSON.stringify(position)) } catch { }
  }
  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    if (restored.current !== storageKey) return
    const el = e.currentTarget
    const away = el.scrollHeight - el.scrollTop - el.clientHeight
    const rose = el.scrollTop < lastTop.current - 0.5
    lastTop.current = el.scrollTop
    if (ownHold(el) && !pinned.current) return anchor ? queueSave(el, (final) => save(el, final), false) : save(el)
    if (follow && pinned.current && gliding(el)) return
    if (follow && stillGoingDown(el)) {
      pinned.current = true
      if (away > 4) {
        if (rose) el.scrollTop = el.scrollHeight
        return
      }
      goingDown.delete(el)
    } else if (follow && pinned.current && away > 4 && !movedByHand()) {
      el.scrollTop = el.scrollHeight
      lastTop.current = el.scrollTop
      noteKeptAtBottom(key, away)
      return
    }
    pinned.current = follow && (pinned.current ? away < 4 || (away < 80 && !(rose && movedByHand())) : !rose && (away < 4 || (away < 80 && movedByHand())))
    if (!anchor) return save(el)
    queueSave(el, (final) => save(el, final), false)
  }
  useLayoutEffect(() => {
    const el = ref.current
    if (!anchor || !el) return
    const end = () => restored.current === storageKey && queueSave(el, (final) => save(el, final), true)
    el.addEventListener('scrollend', end)
    return () => el.removeEventListener('scrollend', end)
  }, [anchor, storageKey, hasRef])
  return { ref, onScroll, pinned }
}

export function rememberedRow(key: string): number | null {
  try {
    const p = JSON.parse(localStorage.getItem(`neurath.scroll.${key}`) ?? 'null') as Position | null
    const index = p && !p.pinned && p.anchor ? Number(p.anchor.index) : NaN
    return Number.isFinite(index) ? index : null
  } catch {
    return null
  }
}

export const AIM_OFFSET = 120

export function aimScroll(key: string, index: number): void {
  const position: Position = { top: 0, left: 0, pinned: false, anchor: { index: String(index), offset: AIM_OFFSET } }
  try { localStorage.setItem(`neurath.scroll.${key}`, JSON.stringify(position)) } catch { }
}

export function holdRow(el: HTMLElement, index: number): void {
  holdAnchor(el, { index: String(index), offset: AIM_OFFSET })
}

export function glideToRow(el: HTMLElement, index: number, arrived?: () => void): void {
  const row = el.querySelector<HTMLElement>(`[data-index="${CSS.escape(String(index))}"]`)
  if (!row) return
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    holdRow(el, index)
    return arrived?.()
  }
  const delta = row.getBoundingClientRect().top - el.getBoundingClientRect().top - AIM_OFFSET
  const target = el.scrollTop + delta
  const near = el.clientHeight
  if (Math.abs(delta) > near) el.scrollTop = target - Math.sign(delta) * near
  let done = false
  const settle = () => {
    if (done) return
    done = true
    el.removeEventListener('scrollend', settle)
    holdRow(el, index)
    arrived?.()
  }
  if (Math.abs(delta) < 2) return settle()
  el.addEventListener('scrollend', settle)
  setTimeout(settle, 1200)
  requestAnimationFrame(() => el.scrollTo({ top: target, behavior: 'smooth' }))
}

function holdAnchor(el: HTMLElement, a: NonNullable<Position['anchor']>): void {
  let frames = 0
  let steady = 0
  const step = () => {
    if (!el.isConnected) return
    const row = el.querySelector<HTMLElement>(`[data-index="${CSS.escape(a.index)}"]`)
    if (!row) return
    const delta = row.getBoundingClientRect().top - el.getBoundingClientRect().top - a.offset
    if (Math.abs(delta) >= 1) {
      holdBy(el, delta)
      steady = 0
    } else steady++
    if (steady < 5 && ++frames < 90) requestAnimationFrame(step)
  }
  step()
}
