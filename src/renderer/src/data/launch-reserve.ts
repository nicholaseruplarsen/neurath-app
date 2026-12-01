import { useLayoutEffect, type RefObject } from 'react'

type Box = { left: number; right: number; top: number; bottom: number }

const GAP = 8

export function launchReserve(pill: Box | null, bar: Box): number {
  if (!pill) return 0
  const overlaps = pill.left < bar.right && pill.right > bar.left && pill.top < bar.bottom && pill.bottom > bar.top
  return overlaps ? Math.ceil(bar.right - pill.left + GAP) : 0
}

export const LAUNCH_EVENT = 'neurath:float-launch'

export function useLaunchReserve(bar: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = bar.current
    if (!el) return
    let frame = 0
    const check = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const inMain = el.closest('.screen-harness-live .hxl-body:not(.has-grid)')
        const pill = (inMain && document.querySelector('.float-launch')?.getBoundingClientRect()) || null
        const px = launchReserve(pill, el.getBoundingClientRect())
        el.style.paddingRight = px ? `${px}px` : ''
      })
    }
    check()
    const watch = new ResizeObserver(check)
    watch.observe(el)
    window.addEventListener(LAUNCH_EVENT, check)
    return () => {
      cancelAnimationFrame(frame)
      watch.disconnect()
      window.removeEventListener(LAUNCH_EVENT, check)
    }
  }, [bar])
}
