import type { CSSProperties } from 'react'
import { setiIcon } from '@/data/seti'
import '@/styles/seti.css'

export function SetiIcon({ path, className }: { path: string; className?: string }) {
  const g = setiIcon(path)
  return (
    <span className={`seti-icon${className ? ` ${className}` : ''}`} style={{ '--seti-dark': g.dark, '--seti-light': g.light } as CSSProperties} aria-hidden>
      {g.char}
    </span>
  )
}
