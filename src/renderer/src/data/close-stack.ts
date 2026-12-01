import { useEffect, useRef } from 'react'
import { CLOSE_EVENT } from './files'
import { moduleCopy } from './module-copy'

export type CloseLayer = 'floating' | 'pane'
const RANK: Record<CloseLayer, number> = { floating: 2, pane: 1 }

interface Entry {
  name: string
  layer: CloseLayer
  at: number
  close: () => void
}

const copy = moduleCopy('close-stack')
const entries = copy.keep('entries', () => new Set<Entry>())
const seq = copy.keep('seq', () => ({ n: 0 }))
const claims = copy.keep('claims', () => new Set<() => string | null>())

export function claimClose(claim: () => string | null): () => void {
  claims.add(claim)
  return () => void claims.delete(claim)
}

export const POPOVER_SELECTOR = '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"], .menu, .slash-list, .float-picker-list'

function floats(el: HTMLElement): boolean {
  if (el.getAttribute('role') !== 'listbox') return true
  for (let n: HTMLElement | null = el; n && !n.matches('.float-chat, body'); n = n.parentElement) {
    const p = getComputedStyle(n).position
    if (p === 'absolute' || p === 'fixed') return true
  }
  return false
}

export const isPopover = (el: HTMLElement): boolean => !el.matches('.float-card, .usage-tip') && floats(el)

function openPopover(): HTMLElement | null {
  const all = [...document.querySelectorAll<HTMLElement>(POPOVER_SELECTOR)].filter(isPopover)
  const shown = all.filter((el) => el.checkVisibility?.() ?? el.offsetParent !== null)
  return shown[shown.length - 1] ?? null
}

function escape(el: HTMLElement): void {
  const target = el.contains(document.activeElement) ? (document.activeElement as HTMLElement) : el
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
}

export function closeStack(): { name: string; layer: CloseLayer | 'popover' }[] {
  const pop = openPopover()
  const regs = [...entries].sort((a, b) => RANK[b.layer] - RANK[a.layer] || b.at - a.at).map((e) => ({ name: e.name, layer: e.layer }))
  return [...(pop ? [{ name: pop.getAttribute('aria-label') || pop.className || 'popover', layer: 'popover' as const }] : []), ...regs]
}

export function closeTopmost(): { name: string; layer: CloseLayer | 'popover' } | null {
  const pop = openPopover()
  if (pop) {
    escape(pop)
    return { name: pop.getAttribute('aria-label') || pop.className || 'popover', layer: 'popover' }
  }
  for (const claim of claims) {
    const name = claim()
    if (name) return { name, layer: 'pane' }
  }
  const top = [...entries].sort((a, b) => RANK[b.layer] - RANK[a.layer] || b.at - a.at)[0]
  if (!top) return null
  entries.delete(top)
  top.close()
  return { name: top.name, layer: top.layer }
}

export function useClosable(open: boolean, layer: CloseLayer, name: string, close: () => void): void {
  const latest = useRef(close)
  latest.current = close
  useEffect(() => {
    if (!open) return
    const entry: Entry = { name, layer, at: ++seq.n, close: () => latest.current() }
    entries.add(entry)
    return () => void entries.delete(entry)
  }, [open, layer, name])
}

const onClose = (e: Event): void => {
  if (e.defaultPrevented) return
  if (closeTopmost()) e.preventDefault()
}
window.addEventListener(CLOSE_EVENT, onClose)
copy.onReplace(() => window.removeEventListener(CLOSE_EVENT, onClose))
