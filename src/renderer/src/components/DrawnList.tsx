import type { ReactNode } from 'react'
import { segmentIndex, segmentKey, useDrawnRange, type DrawnStore } from '@/data/drawn'
import type { Laid } from '@/data/plan'
import type { Segment } from '@/data/tool-runs'

type Seg<T> = Segment<Laid<T>>

export function DrawnList<T extends { key: string; item: { index?: number } }>({ list, segs, render }: { list: DrawnStore; segs: Seg<T>[]; render: (seg: Seg<T>) => ReactNode }) {
  const { from, to, top, bottom } = useDrawnRange(list, segs.map(segmentIndex), segs.map(segmentKey))
  return (
    <>
      <div className="t-vpad" data-vpad="top" aria-hidden ref={(el) => void (list.pad = el)} style={top > 0 ? { height: top } : { display: 'none' }} />
      {segs.slice(from, to).map(render)}
      <div className="t-vpad" data-vpad="bottom" aria-hidden style={bottom > 0 ? { height: bottom } : { display: 'none' }} />
    </>
  )
}
