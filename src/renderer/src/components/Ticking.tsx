import { useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react'
import { onTick } from '@/data/chat-status'

type Paint = { text: (now: number) => string; style?: (now: number) => CSSProperties | undefined }

function paintInto(el: HTMLElement | null, p: Paint, now: number): void {
  if (!el) return
  const text = p.text(now)
  if (el.textContent !== text) el.textContent = text
  if (!p.style) return
  const color = p.style(now)?.color
  const want = typeof color === 'string' ? color : ''
  if (el.style.color !== want) el.style.color = want
}

export function Ticking({ text, style, className, title }: Paint & { className?: string; title?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const paint = useRef<Paint>({ text, style })
  paint.current = { text, style }
  useLayoutEffect(() => paintInto(ref.current, paint.current, Date.now()))
  useEffect(() => onTick((now) => paintInto(ref.current, paint.current, now)), [])
  return <span ref={ref} className={className} title={title} />
}
