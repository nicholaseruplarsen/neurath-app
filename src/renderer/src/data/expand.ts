import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

const ID = 'expand'
const MAX_MOVED = 60

let timing: { open: number; close: number; easing: string } | null = null
const times = () => {
  if (timing) return timing
  const s = getComputedStyle(document.documentElement)
  const dur = parseFloat(s.getPropertyValue('--dur')) || 160
  timing = { open: dur * 1.25, close: dur, easing: s.getPropertyValue('--ease').trim() || 'ease-out' }
  return timing
}
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY
    if (o === 'auto' || o === 'scroll') return p
  }
  return null
}

function onScreenBelow(root: HTMLElement): HTMLElement[] {
  const scroller = scrollParent(root)
  const limit = scroller ? scroller.getBoundingClientRect().bottom : innerHeight
  const out: HTMLElement[] = []
  for (let el: HTMLElement | null = root; el && el !== scroller && el !== document.body; el = el.parentElement) {
    for (let s = el.nextElementSibling; s; s = s.nextElementSibling) {
      if (!(s instanceof HTMLElement)) continue
      if (s.getBoundingClientRect().top > limit || out.length >= MAX_MOVED) return out
      const pos = getComputedStyle(s).position
      if (pos !== 'absolute' && pos !== 'fixed' && pos !== 'sticky') out.push(s)
    }
  }
  return out
}

const ours = (el: Element) => el.getAnimations().filter((a) => a.id === ID)
const offsetY = (el: HTMLElement) => (ours(el).length ? new DOMMatrix(getComputedStyle(el).transform).m42 : null)

interface Snap {
  els: HTMLElement[]
  tops: number[]
  clipAt: number | null
  reduced: boolean
}

export function useExpand(open: boolean, root: RefObject<HTMLElement | null>, clip: RefObject<HTMLElement | null>, body: RefObject<HTMLElement | null>) {
  const [closing, setClosing] = useState(false)
  const snap = useRef<Snap | null>(null)
  const was = useRef(open)
  const gen = useRef(0)

  useLayoutEffect(() => {
    if (was.current === open) return
    was.current = open
    const s = snap.current
    snap.current = null
    const g = ++gen.current
    const c = clip.current
    if (!s) {
      if (open) setClosing(false)
      return
    }
    if (s.reduced) {
      if (open) c?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: times().close, easing: times().easing, id: ID })
      return
    }
    const shut = run(s, c, body.current, open)
    if (open) return
    if (!shut) setClosing(false)
    else void shut.then(() => gen.current === g && setClosing(false))
  }, [open])

  const before = () => {
    const r = root.current
    if (!r) return
    if (reduced()) {
      snap.current = { els: [], tops: [], clipAt: null, reduced: true }
      setClosing(false)
      return
    }
    const els = onScreenBelow(r)
    snap.current = { els, tops: els.map((e) => e.getBoundingClientRect().top), clipAt: clip.current ? offsetY(clip.current) : null, reduced: false }
    setClosing(open)
  }

  return { closing, shown: open || closing, before }
}

function run(s: Snap, c: HTMLElement | null, b: HTMLElement | null, opening: boolean): Promise<unknown> | null {
  const { easing } = times()
  const duration = opening ? times().open : times().close
  for (const el of [...s.els, ...(c ? [c] : []), ...(b ? [b] : [])]) for (const a of ours(el)) a.cancel()
  s.els.forEach((el, i) => {
    const d = s.tops[i] - el.getBoundingClientRect().top
    if (Math.abs(d) >= 0.5) el.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration, easing, composite: 'add', id: ID })
  })
  if (!c || !b) return null
  const h = c.offsetHeight
  if (!h) return null
  const from = Math.max(-h, Math.min(0, s.clipAt ?? (opening ? -h : 0)))
  const to = opening ? 0 : -h
  const fill = opening ? 'none' : 'forwards'
  c.style.overflow = 'hidden'
  c.style.pointerEvents = 'none'
  const shut = c.animate([{ transform: `translateY(${from}px)` }, { transform: `translateY(${to}px)` }], { duration, easing, fill, id: ID })
  b.animate([{ transform: `translateY(${-from}px)` }, { transform: `translateY(${-to}px)` }], { duration, easing, fill, id: ID })
  return shut.finished.then(
    () => {
      c.style.overflow = ''
      c.style.pointerEvents = ''
    },
    () => undefined
  )
}
