import { Activity, memo, Profiler, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Mend } from '@/components/Mend'
import { journalHiddenRender, journalRender, journalScreenGone, journalScreenShown } from '@/data/journal'

const DROP_AFTER_MS = 5 * 60_000
export const Kept = memo(
  function Kept({ id, show, children }: { id: string; show: boolean; children: ReactNode }) {
    const [screen] = useState(children)
    const [dropped, setDropped] = useState(false)
    useEffect(() => {
      if (show) return setDropped(false)
      const t = setTimeout(() => setDropped(true), DROP_AFTER_MS)
      return () => clearTimeout(t)
    }, [show])
    const box = useRef<HTMLDivElement>(null)
    const gone = dropped && !show
    useLayoutEffect(() => {
      if (gone) journalScreenGone(id)
      else journalScreenShown(id, show)
    }, [id, show, gone])
    useLayoutEffect(() => () => journalScreenGone(id), [id])
    useLayoutEffect(() => {
      if (!show || !box.current) return
      for (const a of box.current.getAnimations({ subtree: true }))
        if (a instanceof CSSAnimation && a.effect?.getComputedTiming().iterations !== Infinity) a.finish()
    }, [show])
    if (gone) return null
    return (
      <Activity mode={show ? 'visible' : 'hidden'}>
        <div className="kept" ref={box}>
          <Profiler id={id} onRender={show ? journalRender : journalHiddenRender}><Mend region={id}>{screen}</Mend></Profiler>
        </div>
      </Activity>
    )
  },
  (a, b) => a.show === b.show
)
