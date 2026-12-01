import { useEffect, useState } from 'react'
import { chatAbout, inspect, inspectLabel, onToggleInspect, toggleInspect } from '@/data/inspect'

export function Inspector() {
  const [on, setOn] = useState(false)
  const [hover, setHover] = useState<{ rect: DOMRect; label: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => onToggleInspect(() => setOn((v) => !v)), [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault()
        toggleInspect()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!on) {
      setHover(null)
      return
    }
    const target = (e: MouseEvent) => {
      const el = document.elementFromPoint(e.clientX, e.clientY)
      return el && el !== document.documentElement && el !== document.body ? el : null
    }
    const move = (e: MouseEvent) => {
      const el = target(e)
      setHover(el ? { rect: el.getBoundingClientRect(), label: inspectLabel(inspect(el)) } : null)
    }
    const block = (e: Event) => {
      e.preventDefault()
      e.stopPropagation()
    }
    const click = (e: MouseEvent) => {
      block(e)
      const el = target(e)
      setOn(false)
      if (!el) return
      const picked = inspect(el)
      window.neurath
        .call<{ filesRoot?: string }>('config')
        .then((c) => {
          if (!c.filesRoot) throw new Error('the app doesn’t know where its repo is')
          return chatAbout(picked, c.filesRoot)
        })
        .catch((err: unknown) => setError(`Couldn’t open a chat: ${err instanceof Error ? err.message : String(err)}`))
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        block(e)
        setOn(false)
      }
    }
    window.addEventListener('mousemove', move, true)
    window.addEventListener('pointerdown', block, true)
    window.addEventListener('mousedown', block, true)
    window.addEventListener('mouseup', block, true)
    window.addEventListener('click', click, true)
    window.addEventListener('keydown', key, true)
    document.documentElement.classList.add('is-inspecting')
    return () => {
      window.removeEventListener('mousemove', move, true)
      window.removeEventListener('pointerdown', block, true)
      window.removeEventListener('mousedown', block, true)
      window.removeEventListener('mouseup', block, true)
      window.removeEventListener('click', click, true)
      window.removeEventListener('keydown', key, true)
      document.documentElement.classList.remove('is-inspecting')
    }
  }, [on])

  useEffect(() => {
    if (!error) return
    const t = setTimeout(() => setError(null), 5000)
    return () => clearTimeout(t)
  }, [error])

  return (
    <>
      {on && (
        <div className="inspect-layer" aria-hidden>
          <p className="inspect-hint small">Click anything to chat about it · Esc to stop</p>
          {hover && (
            <div className="inspect-box" style={{ transform: `translate3d(${hover.rect.left}px, ${hover.rect.top}px, 0)`, width: hover.rect.width, height: hover.rect.height }}>
              <span className="inspect-tag">{hover.label}</span>
            </div>
          )}
        </div>
      )}
      {error && (
        <p className="inspect-error small" role="alert">
          {error}
        </p>
      )}
    </>
  )
}
