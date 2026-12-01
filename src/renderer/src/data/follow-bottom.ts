import { useCallback, useLayoutEffect, useRef, useState, type DependencyList, type RefObject, type UIEvent } from 'react'

const NEAR_PX = 24

export const nearBottom = (el: HTMLElement, px = NEAR_PX): boolean => el.scrollHeight - el.scrollTop - el.clientHeight < px

export function useFollowBottom(ref: RefObject<HTMLElement | null>, content: DependencyList, reset: unknown = null) {
  const wasAtBottom = useRef(true)
  const [missed, setMissed] = useState(false)
  const toBottom = useCallback(() => {
    const el = ref.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    wasAtBottom.current = true
    setMissed(false)
  }, [ref])
  useLayoutEffect(() => {
    wasAtBottom.current = true
    setMissed(false)
  }, [reset])
  useLayoutEffect(() => {
    if (wasAtBottom.current) toBottom()
    else setMissed(true)
  }, [reset, ...content])
  const onScroll = useCallback((e: UIEvent<HTMLElement>) => {
    wasAtBottom.current = nearBottom(e.currentTarget)
    if (wasAtBottom.current) setMissed(false)
  }, [])
  return { missed, toBottom, onScroll }
}
