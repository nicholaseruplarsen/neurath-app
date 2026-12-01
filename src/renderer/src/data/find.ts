import { useEffect, type RefObject } from 'react'

let lastPane: Element | null = null
if (typeof window !== 'undefined') {
  const note = (e: Event) => {
    const pane = (e.target as Element | null)?.closest?.('[data-find-pane]')
    if (pane) lastPane = pane
  }
  window.addEventListener('pointerdown', note, true)
  window.addEventListener('focusin', note, true)
}

const shown = (el: Element | null | undefined): el is Element => !!el && el.isConnected && el.getClientRects().length > 0

export function findTargetPane(): Element | null {
  const focused = document.activeElement?.closest('[data-find-pane]')
  if (shown(focused)) return focused
  if (shown(lastPane)) return lastPane
  return [...document.querySelectorAll('[data-find-pane]')].find(shown) ?? null
}

export function openFind(query?: string): boolean {
  const pane = findTargetPane()
  if (!pane) return false
  pane.dispatchEvent(new CustomEvent('neurath:find', { bubbles: true, detail: { query } }))
  return true
}

export function useFindShortcut(open: (query?: string) => void, pane?: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f')) return
      if (pane ? !pane.current || findTargetPane() !== pane.current : document.activeElement?.closest('[data-find-pane]')) return
      e.preventDefault()
      open()
    }
    const onFind = (e: Event) => {
      if (pane && e.target === pane.current) open((e as CustomEvent<{ query?: string }>).detail?.query)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('neurath:find', onFind)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('neurath:find', onFind)
    }
  }, [open, pane])
}
