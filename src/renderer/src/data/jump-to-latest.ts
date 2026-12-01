import { useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import { opening } from './opening'
import { gliding, holdToBottom } from './scroll'

const below = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight

export function useJumpToLatest(ref: RefObject<HTMLDivElement | null>, pinned: MutableRefObject<boolean>, content: string) {
  const [away, setAway] = useState(false)
  const [fresh, setFresh] = useState(false)
  const seen = useRef(content)
  const isAway = (el: HTMLElement) => (pinned.current ? !gliding(el) && below(el) >= 80 : below(el) > 4)
  useEffect(() => {
    if (seen.current === content) return
    seen.current = content
    if (opening()) return
    const frame = requestAnimationFrame(() => {
      const el = ref.current
      if (!el || !isAway(el)) return
      setAway(true)
      setFresh(true)
    })
    return () => cancelAnimationFrame(frame)
  }, [content])
  const scrollFrame = useRef(0)
  useEffect(() => () => cancelAnimationFrame(scrollFrame.current), [])
  const onScroll = () => {
    if (scrollFrame.current) return
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = 0
      const el = ref.current
      if (!el) return
      const now = isAway(el)
      setAway(now)
      if (!now) setFresh(false)
    })
  }
  const jump = (far = false) => {
    const el = ref.current
    if (!el) return
    pinned.current = true
    holdToBottom(el)
    const instant = far || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({ top: el.scrollHeight, behavior: instant ? 'auto' : 'smooth' })
    setAway(false)
    setFresh(false)
  }
  return { away, fresh, onScroll, jump }
}
