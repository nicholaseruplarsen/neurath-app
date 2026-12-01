import { useEffect, useRef, type RefObject } from 'react'
import { thumbOf, type Thumb } from '@/data/overlay-bar'

export function OverlayScrollbar({ target }: { target: RefObject<HTMLElement | null> }) {
  const track = useRef<HTMLDivElement>(null)
  const thumb = useRef<HTMLDivElement>(null)
  const bar = useRef<Thumb | null>(null)
  const hide = useRef<number | undefined>(undefined)

  useEffect(() => {
    const el = target.current
    const t = track.current
    const th = thumb.current
    if (!el || !t || !th) return
    const measure = () => {
      const b = thumbOf(el.scrollTop, el.scrollHeight, el.clientHeight)
      bar.current = b
      t.hidden = !b
      if (!b) return
      th.style.height = `${b.size}px`
      th.style.transform = `translateY(${b.top}px)`
    }
    const onScroll = () => {
      measure()
      t.classList.add('is-on')
      window.clearTimeout(hide.current)
      hide.current = window.setTimeout(() => t.classList.remove('is-on'), 900)
    }
    measure()
    el.addEventListener('scroll', onScroll, { passive: true })
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    return () => {
      el.removeEventListener('scroll', onScroll)
      ro.disconnect()
      window.clearTimeout(hide.current)
    }
  }, [target])

  return (
    <div ref={track} className="ov-scroll" aria-hidden hidden>
      <div
        ref={thumb}
        className="ov-scroll-thumb"
        onPointerDown={(e) => {
          const el = target.current
          const b = bar.current
          const t = track.current
          if (!el || !b || !t || e.button !== 0) return
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          t.classList.add('is-drag')
          const y0 = e.clientY
          const s0 = el.scrollTop
          const ratio = (el.scrollHeight - el.clientHeight) / (el.clientHeight - b.size)
          const move = (m: PointerEvent) => {
            el.scrollTop = s0 + (m.clientY - y0) * ratio
          }
          const up = () => {
            t.classList.remove('is-drag')
            window.removeEventListener('pointermove', move)
            window.removeEventListener('pointerup', up)
          }
          window.addEventListener('pointermove', move)
          window.addEventListener('pointerup', up)
        }}
      />
    </div>
  )
}
