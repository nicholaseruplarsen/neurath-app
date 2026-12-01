export type Box = { top: number; bottom: number; left: number; right: number }

export function quotePlace(r: Box, box: Box, vw: number, vh: number): { top: number; left: number } | null {
  if (r.bottom < box.top || r.top > box.bottom) return null
  return { top: Math.min(Math.max(r.bottom + 6, box.top + 6), box.bottom - 36, vh - 36), left: Math.min(Math.max(r.right - 40, box.left + 6), vw - 130) }
}

export type QuoteStep = 'place' | 'clear' | 'none'

export function quoteStep(event: 'selectionchange' | 'scrollend' | 'resize', selected: boolean, shown: boolean): QuoteStep {
  if (!selected) return shown ? 'clear' : 'none'
  if (event === 'selectionchange' || event === 'scrollend') return 'place'
  return shown ? 'clear' : 'none'
}

export type Focused = { tag: string; editable: boolean } | null

export function quoteSkip(focused: Focused, anchorInside: boolean | null, shown: boolean): boolean {
  if (shown) return false
  if (focused && (focused.editable || focused.tag === 'INPUT' || focused.tag === 'TEXTAREA')) return true
  return anchorInside === false
}
