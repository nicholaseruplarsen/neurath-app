import { useEffect, useRef, type RefObject } from 'react'

export function useFollowSelected(list: RefObject<HTMLElement | null>, selected: string, present: boolean, foldedGroupOf: (id: string) => string | null, unfold: (group: string) => void): void {
  const followed = useRef<string | null>(null)
  const first = useRef(true)
  useEffect(() => {
    if (!selected || !present || followed.current === selected) return
    followed.current = selected
    const group = foldedGroupOf(selected)
    if (group) unfold(group)
    const smooth = !first.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    first.current = false
    let tries = 0
    let frame = 0
    const scroll = () => {
      const row = list.current?.querySelector<HTMLElement>(`[data-row][data-id="${CSS.escape(selected)}"]`)
      if (row) return row.scrollIntoView({ block: 'nearest', behavior: smooth ? 'smooth' : 'auto' })
      if (++tries < 10) frame = requestAnimationFrame(scroll)
    }
    frame = requestAnimationFrame(scroll)
    return () => cancelAnimationFrame(frame)
  }, [selected, present]) // eslint-disable-line react-hooks/exhaustive-deps -- follows a change of selection only
}
