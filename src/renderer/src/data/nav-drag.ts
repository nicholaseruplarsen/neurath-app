import { useEffect, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { dropIndex } from '@/data/nav-order'

const THRESHOLD = 4
const SETTLE = 'transform calc(var(--dur) * 1.4) var(--ease)'

const siblingsOf = (el: HTMLElement) => [...(el.parentElement?.children ?? [])].filter((c): c is HTMLElement => c instanceof HTMLElement && c.hasAttribute('data-drag'))
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export function useNavDrag(ref: RefObject<HTMLElement | null>, onMove: (key: string, to: number) => void, enabled: boolean): void {
  useEffect(() => {
    const nav = ref.current
    if (!nav || !enabled) return

    const commit = (key: string, to: number, focus?: HTMLElement | null) => {
      flushSync(() => onMove(key, to))
      focus?.focus({ preventScroll: true })
    }

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey) return
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-drag]')
      if (!el || !nav.contains(el)) return
      const startY = e.clientY
      let started = false
      let sibs: HTMLElement[] = []
      let rects: DOMRect[] = []
      let from = 0
      let to = 0
      let step = 0
      let lo = 0
      let hi = 0

      const begin = () => {
        started = true
        sibs = siblingsOf(el)
        rects = sibs.map((s) => s.getBoundingClientRect())
        from = sibs.indexOf(el)
        to = from
        const me = rects[from]
        const next = rects[from + 1] ?? rects[from - 1]
        const gap = next ? Math.max(0, next.top > me.top ? next.top - me.bottom : me.top - next.bottom) : 0
        step = me.height + gap
        lo = rects[0].top - me.top
        hi = rects[rects.length - 1].bottom - me.bottom
        for (const s of sibs) if (s !== el) s.style.transition = reduced() ? '' : SETTLE
        el.style.transition = 'none'
        el.classList.add('is-lifted')
        nav.classList.add('is-reordering')
      }

      const offsetFor = (i: number) => {
        const gap = step - rects[from].height
        const span = (list: DOMRect[]) => list.reduce((n, r) => n + r.height + gap, 0)
        return i > from ? span(rects.slice(from + 1, i + 1)) : i < from ? -span(rects.slice(i, from)) : 0
      }

      const layout = () => {
        sibs.forEach((s, j) => {
          if (s === el) return
          const shift = j > from && j <= to ? -step : j < from && j >= to ? step : 0
          s.style.transform = shift ? `translate3d(0, ${shift}px, 0)` : ''
        })
      }

      const move = (ev: PointerEvent) => {
        const dy = ev.clientY - startY
        if (!started) {
          if (Math.abs(dy) < THRESHOLD) return
          begin()
        }
        ev.preventDefault()
        const band = dy < lo ? lo + (dy - lo) * 0.2 : dy > hi ? hi + (dy - hi) * 0.2 : dy
        el.style.transform = `translate3d(0, ${band}px, 0)`
        const centre = (rects[from].top + rects[from].bottom) / 2 + band
        const mids = rects.filter((_, j) => j !== from).map((r) => (r.top + r.bottom) / 2)
        const next = dropIndex(mids, centre)
        if (next !== to) {
          to = next
          layout()
        }
      }

      const clear = () => {
        for (const s of sibs) {
          s.style.transition = ''
          s.style.transform = ''
        }
        el.classList.remove('is-lifted')
        nav.classList.remove('is-reordering')
      }

      const finish = (land: number) => {
        el.style.transition = reduced() ? '' : SETTLE
        el.style.transform = `translate3d(0, ${offsetFor(land)}px, 0)`
        el.classList.remove('is-lifted')
        const key = el.dataset.drag!
        let done = false
        const end = () => {
          if (done) return
          done = true
          el.removeEventListener('transitionend', onEnd)
          if (land !== from) commit(key, land)
          clear()
        }
        const onEnd = (te: TransitionEvent) => te.target === el && te.propertyName === 'transform' && end()
        if (reduced()) return end()
        el.addEventListener('transitionend', onEnd)
        setTimeout(end, 600)
      }

      const stop = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', cancel)
        window.removeEventListener('keydown', esc, true)
      }
      const up = () => {
        stop()
        if (!started) return
        const swallow = (ce: MouseEvent) => {
          ce.preventDefault()
          ce.stopPropagation()
        }
        window.addEventListener('click', swallow, { capture: true, once: true })
        setTimeout(() => window.removeEventListener('click', swallow, true), 0)
        finish(to)
      }
      const cancel = () => {
        stop()
        if (!started) return
        to = from
        layout()
        finish(from)
      }
      const esc = (ke: KeyboardEvent) => {
        if (ke.key !== 'Escape' || !started) return
        ke.preventDefault()
        ke.stopPropagation()
        cancel()
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', cancel)
      window.addEventListener('keydown', esc, true)
    }

    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.metaKey || e.ctrlKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-drag]')
      if (!el || !nav.contains(el)) return
      const sibs = siblingsOf(el)
      const at = sibs.indexOf(el) + (e.key === 'ArrowUp' ? -1 : 1)
      if (at < 0 || at >= sibs.length) return
      e.preventDefault()
      commit(el.dataset.drag!, at, document.activeElement as HTMLElement | null)
    }

    nav.addEventListener('pointerdown', onDown)
    nav.addEventListener('keydown', onKey)
    return () => {
      nav.removeEventListener('pointerdown', onDown)
      nav.removeEventListener('keydown', onKey)
    }
  }, [ref, onMove, enabled])
}
