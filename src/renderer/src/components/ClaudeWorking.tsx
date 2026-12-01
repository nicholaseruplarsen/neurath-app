import { useEffect, useRef, type CSSProperties } from 'react'
import { workingSheets, type WorkingActivity } from '@/data/claude-working'

export function ClaudeWorking({ activity = 'default', size = 20, label = 'Running' }: { activity?: WorkingActivity; size?: number; label?: string }) {
  const sheet = workingSheets[activity]
  const strip = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const element = strip.current
    if (!element) return
    const observer = new IntersectionObserver(([entry]) => {
      element.style.animationPlayState = entry.isIntersecting ? 'running' : 'paused'
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const style = {
    width: size, height: size,
    '--working-height': `${sheet.frames * size}px`,
    '--working-end': `${-(sheet.frames - 1) * size}px`,
    '--working-rest': `${-sheet.rest * size}px`,
    '--working-frames': sheet.frames,
    '--working-duration': `${sheet.frames * sheet.frameMs}ms`,
    '--working-image': `url("${sheet.url}")`
  } as CSSProperties
  return <span className="claude-working" style={style} role="img" aria-label={label}>
    <span ref={strip} className="claude-working-strip" aria-hidden="true" />
  </span>
}
