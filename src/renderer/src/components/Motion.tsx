import { useRef, type ReactNode } from 'react'
import { useMotionOn } from '@/data/motion'

export function RiseOnChange({ value, className, title, children }: { value: unknown; className?: string; title?: string; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null)
  useMotionOn(ref, value, 'rise')
  return (
    <span ref={ref} className={className} title={title}>
      {children}
    </span>
  )
}
