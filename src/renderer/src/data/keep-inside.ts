import { useLayoutEffect, type RefObject } from 'react'

const MARGIN = 8

function bounds(tip: HTMLElement) {
  const pane = tip.closest('.hxl-chat, .float-card')?.getBoundingClientRect()
  const left = Math.max(0, pane?.left ?? 0) + MARGIN
  const right = Math.min(window.innerWidth, pane?.right ?? window.innerWidth) - MARGIN
  const top = Math.max(0, pane?.top ?? 0) + MARGIN
  const bottom = Math.min(window.innerHeight, pane?.bottom ?? window.innerHeight) - MARGIN
  return { left, right, top, bottom }
}

export function placeInside(tip: HTMLElement): void {
  tip.style.translate = ''
  tip.style.maxWidth = ''
  tip.style.maxHeight = ''
  tip.style.overflowY = ''
  tip.removeAttribute('data-below')
  const b = bounds(tip)
  tip.style.maxWidth = `${Math.max(160, b.right - b.left)}px`
  let r = tip.getBoundingClientRect()
  if (r.top < b.top) {
    const trigger = tip.parentElement?.getBoundingClientRect()
    if (trigger && b.bottom - trigger.bottom > trigger.top - b.top) {
      tip.setAttribute('data-below', '')
      r = tip.getBoundingClientRect()
    }
    const room = tip.hasAttribute('data-below') ? b.bottom - r.top : r.bottom - b.top
    tip.style.maxHeight = `${Math.max(120, room)}px`
    tip.style.overflowY = 'auto'
    r = tip.getBoundingClientRect()
  }
  const dx = r.right > b.right ? b.right - r.right : 0
  const shifted = r.left + dx < b.left ? b.left - r.left : dx
  if (shifted) tip.style.translate = `${Math.round(shifted)}px 0`
}

export function useKeepInside(tip: RefObject<HTMLElement | null>, open: boolean): void {
  useLayoutEffect(() => {
    const el = tip.current
    if (!el || !open) return
    placeInside(el)
    let frame = 0
    let size = `${el.offsetWidth}x${el.offsetHeight}`
    const again = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        placeInside(el)
        size = `${el.offsetWidth}x${el.offsetHeight}`
      })
    }
    const grown = new ResizeObserver(() => size !== `${el.offsetWidth}x${el.offsetHeight}` && again())
    grown.observe(el)
    window.addEventListener('resize', again)
    return () => {
      cancelAnimationFrame(frame)
      grown.disconnect()
      window.removeEventListener('resize', again)
    }
  }, [open])
}
