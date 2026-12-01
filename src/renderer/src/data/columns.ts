import { useLayoutEffect, useState, type RefObject } from 'react'

export const columnsFor = (width: number, min: number, gap: number): number => Math.max(1, Math.floor((width + gap) / (min + gap)))

export function useColumns(ref: RefObject<HTMLElement | null>, min: number, gap: number, mounted: boolean): number {
  const [n, setN] = useState(1)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      if (e && e.contentRect.width > 0) setN(columnsFor(e.contentRect.width, min, gap))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref, min, gap, mounted])
  return n
}
