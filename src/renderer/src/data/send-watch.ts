import { journalMark } from './journal'
import './scroll-watch'
import { noteSent } from './scroll'
import { markHop, startTrace } from './send-trace'
import type { SendHop } from '../../../shared/send-trace'

const MAX_MS = 30_000
const LAST = 8

const plain = (s: string) => s.replace(/[*_`#>[\]()~|\\-]/g, '').replace(/\s+/g, ' ').trim()

const replyDrawn = (x: Element) => x.matches('.hxl-row, .hxl-live, .t-run')

const shapeOf = (m: Element) => {
  const part = (x: Element) => `${x.className.split(' ').slice(0, 2).join('.') || x.tagName.toLowerCase()}:${Math.round(x.getBoundingClientRect().height)}`
  const kids = [...m.children].map((c) => (c.classList.contains('t-msg-body') ? `[${[...c.children].map(part).join(' ')}]` : part(c)))
  return `${m.className.split(' ').slice(0, 3).join('.')} ${kids.join(' ')}`.slice(0, 240)
}

const under = (m: Element) => {
  const out: string[] = []
  for (let x = (m.closest('.hxl-row, .hxl-live') ?? m).nextElementSibling; x && out.length < 4; x = x.nextElementSibling) out.push(`${x.className.split(' ')[0] || x.tagName.toLowerCase()}:${Math.round(x.getBoundingClientRect().height)}`)
  return out.join(' ')
}

type Milestone = 'bb' | 'st' | 'ak' | 'cl' | 'wk' | 'hm' | 'dl'
const milestones = new Map<string, (k: Milestone) => void>()

const HOP_OF: Partial<Record<Milestone, SendHop>> = { st: 'call', ak: 'acked', dl: 'shown' }
const hopsByChat = new Map<string, (k: Milestone) => void>()

export function sendMilestone(chat: string | null, k: Milestone): void {
  if (!chat) return
  milestones.get(chat)?.(k)
  hopsByChat.get(chat)?.(k)
}

let latest: { chat: string; at: number } | null = null
const watchByChat = new Map<string, (why: string) => void>()

export function lastSend(now = Date.now()): { chat: string; at: number } | null {
  return latest && now - latest.at < MAX_MS ? latest : null
}

export function watchSend(scroller: HTMLElement | null, text: string, chat: string, enterAt: number, nonce?: string): void {
  noteSent(scroller)
  const enterEpoch = Date.now() - Math.max(0, performance.now() - enterAt)
  latest = { chat, at: enterEpoch }
  const stamped = new Set<SendHop>()
  const hop = (k: SendHop) => {
    if (!nonce || stamped.has(k)) return
    stamped.add(k)
    markHop(nonce, chat, k)
  }
  if (nonce) {
    startTrace(chat, nonce, enterEpoch, text)
    hopsByChat.set(chat, (k) => {
      const h = HOP_OF[k]
      if (h) hop(h)
    })
  }
  watchByChat.get(chat)?.('n')
  if (!scroller || typeof ResizeObserver === 'undefined') return
  const typed = text.split('\n').find((l) => l.trim() && !l.trimStart().startsWith('>')) ?? text
  const key = plain(typed).slice(0, 40)
  if (key.length < 3) return
  const visible = () => Math.round(window.visualViewport?.height ?? window.innerHeight)
  const vh0 = visible()
  const box = document.activeElement instanceof HTMLTextAreaElement ? document.activeElement : null
  const e = { t: Date.now(), k: 'sm', ch: chat, sh: -1, n: 0, mv: 0, mx: 0, gn: 0, dp: 0, rs: 0, h0: 0, h1: 0, ms: [] as (number | string)[][], sp: [] as (number | string)[][], lb: [] as (number | string)[][], sg: 0, end: 't', kb: [] as (number | string)[] }
  const tag = (x: Element | null) => (x ? `${x.tagName.toLowerCase()}.${[...x.classList].slice(0, 2).join('.')}` : 'none')
  const moved: string[] = []
  const mo = new MutationObserver((records) => {
    for (const r of records)
      for (const n of r.removedNodes) if (box && moved.length < 3 && n instanceof Element && n.contains(box)) moved.push(`${Math.round(performance.now() - enterAt)} ${tag(n)} from ${tag(r.target as Element)}`)
  })
  if (box) mo.observe(document.body, { childList: true, subtree: true })
  const blurred = (ev: FocusEvent) => {
    if (!box || (e as { bl?: unknown }).bl) return
    const hidden = box.offsetParent === null || getComputedStyle(box).visibility === 'hidden'
    const inert = box.closest('[inert]')
    const stack = (new Error().stack ?? '').split('\n').slice(2, 9).map((l) => l.trim().replace(/\(?https?:\/\/[^/]+/, '(').slice(0, 90)).join(' | ')
    Object.assign(e, { bl: [Math.round(performance.now() - enterAt), tag(ev.relatedTarget as Element | null), hidden ? 1 : 0, inert ? tag(inert) : '', document.visibilityState, moved.join('; '), stack] })
  }
  box?.addEventListener('focusout', blurred)
  const focusLost = () => {
    if (!box || e.kb.length || document.activeElement === box) return
    const to = document.activeElement
    const mend = (globalThis as { __lastMend?: { at: number; region: string; error: string } }).__lastMend
    e.kb = [Math.round(performance.now() - enterAt), box.isConnected ? 1 : 0, box.disabled ? 1 : 0, to ? `${to.tagName.toLowerCase()}.${[...to.classList].slice(0, 2).join('.')}` : 'none', mend && performance.now() - mend.at < 5000 ? `${mend.region}: ${mend.error}`.slice(0, 160) : '']
  }
  let label: string | null = null
  const reached: Partial<Record<Milestone, number>> = {}
  let written = false
  let waitingForDelivery: ReturnType<typeof setTimeout> | undefined
  const write = () => {
    if (written) return
    written = true
    clearTimeout(waitingForDelivery)
    if (milestones.get(chat) === mark) milestones.delete(chat)
    journalMark({ ...e, ...reached })
  }
  const mark = (k: Milestone) => {
    if (reached[k] === undefined) reached[k] = Math.round(performance.now() - enterAt)
    if (k === 'dl' && done) write()
  }
  milestones.set(chat, mark)
  let shape = ''
  let first: { top: number; h: number } | null = null
  let last: number | null = null
  let done = false
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;left:-10px;top:0;width:1px;height:1px;pointer-events:none'
  document.body.appendChild(probe)
  let odd = false
  let frame = 0
  const flip = () => {
    odd = !odd
    probe.style.width = odd ? '2px' : '1px'
    frame = requestAnimationFrame(flip)
  }
  const stop = (why: string) => {
    if (done) return
    done = true
    if (watchByChat.get(chat) === stop) watchByChat.delete(chat)
    if (label?.startsWith('Sending')) e.sg = -Math.round(performance.now() - enterAt)
    cancelAnimationFrame(frame)
    ro.disconnect()
    probe.remove()
    clearTimeout(cap)
    scroller.removeEventListener('wheel', byHand)
    scroller.removeEventListener('touchstart', byHand)
    box?.removeEventListener('focusout', blurred)
    mo.disconnect()
    e.end = first ? why : 'l'
    if (reached.dl !== undefined || why === 't' || why === 'n') write()
    else waitingForDelivery = setTimeout(write, Math.max(0, MAX_MS - (performance.now() - enterAt)))
  }
  const byHand = () => stop('u')
  const ro = new ResizeObserver(() => {
    if (done) return
    focusLost()
    if (!scroller.isConnected) return stop('x')
    const msgs = [...scroller.querySelectorAll<HTMLElement>('.t-msg')].slice(-LAST)
    const mine = msgs.filter((m) => m.classList.contains('t-msg-owner') && m.getBoundingClientRect().height > 0 && plain(m.textContent ?? '').includes(key))
    if (!first && !mine.length) return
    e.n++
    if (!mine.length) return void e.gn++
    if (mine.length > 1) e.dp++
    const m = mine[mine.length - 1]
    const row = m.closest('.hxl-row, .hxl-live') ?? m
    for (let x = row.nextElementSibling; x; x = x.nextElementSibling)
      if (replyDrawn(x)) {
        hop('reply')
        return stop('r')
      }
    const now = Math.round(performance.now() - enterAt)
    const said = m.querySelector('.msg-sent')?.textContent?.trim() ?? ''
    if (said !== label) {
      if (label?.startsWith('Sending')) e.sg = now
      label = said
      if (e.lb.length < 6) e.lb.push([now, said])
    }
    const r = m.getBoundingClientRect()
    const top = r.top
    if (!first) {
      first = { top, h: r.height }
      e.h0 = Math.round(r.height)
      e.sh = Math.round(performance.now() - enterAt)
      hop('drawn')
    }
    if (last !== null && Math.abs(top - last) > 1) {
      e.mv++
      if (e.ms.length < 5) e.ms.push([Math.round(performance.now() - enterAt), Math.round(top - last), visible() - vh0, Math.round(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight), under(m)])
    }
    last = top
    e.mx = Math.max(e.mx, Math.round(Math.abs(top - first.top)))
    if (Math.abs(r.height - first.h) > 1) e.rs++
    const now2 = shapeOf(m)
    if (now2 !== shape) {
      if (e.sp.length < 6) e.sp.push([Math.round(performance.now() - enterAt), Math.round(r.height), now2])
      shape = now2
    }
    e.h1 = Math.round(r.height)
  })
  watchByChat.set(chat, stop)
  ro.observe(probe)
  frame = requestAnimationFrame(flip)
  scroller.addEventListener('wheel', byHand, { passive: true })
  scroller.addEventListener('touchstart', byHand, { passive: true })
  const cap = setTimeout(() => stop('t'), MAX_MS)
}
