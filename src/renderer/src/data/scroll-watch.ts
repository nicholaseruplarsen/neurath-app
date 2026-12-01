import { lastHold } from './drawn'
import { journalMark } from './journal'
import { moduleCopy } from './module-copy'

const AWAY_PX = 80
const IDLE_MS = 60_000
const HAND_MS = 400
const MOVE_PX = 10

type Session = {
  el: HTMLElement
  row: Element | null
  top: number
  st: number
  height: number
  pad: number
  since: number
  rebased: number
  grew: number
  speed: number
  frame: number
  odd: boolean
  probe: HTMLElement
  ro: ResizeObserver
  e: { t: number; k: 'sh'; ch: string; n: number; mv: number; mx: number; bt: number; ms: (number | string)[][] }
}

let session: Session | null = null
let hand = 0

const awayOf = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight
const padOf = (el: HTMLElement) => Math.round(el.querySelector<HTMLElement>(':scope > [data-vpad="top"]')?.offsetHeight ?? 0)
const holdNote = (now: number) => [Math.round(now - lastHold.at), lastHold.d, lastHold.why]
const chatOf =(el: HTMLElement) => el.querySelector('.t-msg[data-chat]')?.getAttribute('data-chat') ?? (location.hash.match(/[0-9a-f]{8}-[0-9a-f-]{27}/) ?? [''])[0]

function rebase(s: Session) {
  const box = s.el.getBoundingClientRect()
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
  s.row = hit?.closest('.hxl-row, .hxl-live, .t-msg') ?? null
  s.top = s.row ? s.row.getBoundingClientRect().top - box.top : 0
  s.st = s.el.scrollTop
  s.height = s.el.scrollHeight
  s.pad = padOf(s.el)
  s.rebased = performance.now()
}

function end() {
  const s = session
  session = null
  if (!s) return
  cancelAnimationFrame(s.frame)
  s.ro.disconnect()
  s.probe.remove()
  if (s.grew > 0) journalMark({ ...s.e, ch: chatOf(s.el), n: s.grew })
}

function flip() {
  const s = session
  if (!s) return
  s.odd = !s.odd
  s.probe.style.width = s.odd ? '2px' : '1px'
  s.frame = requestAnimationFrame(flip)
}

function sample() {
  const s = session
  if (!s || document.hidden) return
  if (!s.el.isConnected || Date.now() - s.since > IDLE_MS) return end()
  const now = performance.now()
  const byHand = now - hand < HAND_MS
  if (byHand) s.since = Date.now()
  if (!s.row?.isConnected) return rebase(s)
  const away = awayOf(s.el)
  const st = s.el.scrollTop
  const top = s.row.getBoundingClientRect().top - s.el.getBoundingClientRect().top
  const shifted = Math.round(top + st - (s.top + s.st))
  const height = s.el.scrollHeight
  const pad = padOf(s.el)
  if (Math.abs(shifted) > 1 || height !== s.height) {
    s.grew++
    const t = Math.round(Date.now() - s.e.t)
    if (away < 4 && !byHand && height !== s.height) {
      s.e.bt = 1
      if (s.e.ms.length < 6) s.e.ms.push([t, 0, 1, shifted, Math.round(st - s.st), height - s.height])
      return end()
    }
    const d = Math.round(top - s.top)
    if (Math.abs(shifted) > 1 && Math.abs(d) > MOVE_PX + s.speed) {
      s.e.mv++
      s.e.mx = Math.max(s.e.mx, Math.abs(d))
      if (s.e.ms.length < 6) s.e.ms.push([t, d, 0, shifted, Math.round(st - s.st), height - s.height, pad - s.pad, ...holdNote(now)])
    }
  }
  if (byHand && away < 4) return end()
  if (Math.abs(shifted) <= 1) s.speed = Math.abs(Math.round(st - s.st))
  rebase(s)
}

function onScroll(ev: Event) {
  const el = ev.target
  if (!(el instanceof HTMLElement) || !el.classList.contains('hxl-transcript')) return
  if (performance.now() - hand > HAND_MS) return
  if (awayOf(el) < AWAY_PX) {
    if (session?.el === el) end()
    return
  }
  if (session?.el === el) return
  end()
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;left:-10px;top:0;width:1px;height:1px;pointer-events:none'
  document.body.appendChild(probe)
  const s: Session = { el, row: null, top: 0, st: 0, height: 0, pad: 0, since: Date.now(), rebased: 0, grew: 0, speed: 0, frame: 0, odd: false, probe, ro: new ResizeObserver(sample), e: { t: Date.now(), k: 'sh', ch: '', n: 0, mv: 0, mx: 0, bt: 0, ms: [] } }
  session = s
  rebase(s)
  s.ro.observe(probe)
  s.frame = requestAnimationFrame(flip)
}

const SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' '])
const inTranscript = (t: EventTarget | null) => t instanceof Element && !!t.closest('.hxl-transcript')
const inField = (t: EventTarget | null) => t instanceof Element && !!t.closest('textarea, input, [contenteditable="true"]')
let pressed = false
const scrollGesture = (e: Event): boolean => {
  if (e.type === 'pointerdown') return (pressed = inTranscript(e.target))
  if (e.type === 'keydown') return SCROLL_KEYS.has((e as KeyboardEvent).key) && !inField(e.target)
  return true
}
const byHand = (e: Event) => void (scrollGesture(e) && (hand = performance.now()))
const dragging = (e: PointerEvent) => void (e.buttons && pressed && (hand = performance.now()))

const HAND = ['wheel', 'touchmove', 'pointerdown', 'keydown']
if (typeof window !== 'undefined' && (!navigator.webdriver || new URLSearchParams(location.search).has('journal'))) {
  for (const k of HAND) window.addEventListener(k, byHand, { capture: true, passive: true })
  window.addEventListener('pointermove', dragging, { capture: true, passive: true })
  window.addEventListener('scroll', onScroll, { capture: true, passive: true })
  moduleCopy('scroll-watch').onReplace(() => {
    end()
    for (const k of HAND) window.removeEventListener(k, byHand, { capture: true })
    window.removeEventListener('pointermove', dragging, { capture: true })
    window.removeEventListener('scroll', onScroll, { capture: true })
  })
}
