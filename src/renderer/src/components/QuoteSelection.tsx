import { useEffect, useState, type RefObject } from 'react'
import { Icon } from '@/components/icons'
import { messageSender, rangeMarkdown, type QuoteDetail } from '@/data/quote'
import { quotePlace, quoteSkip, quoteStep } from '@/data/quote-place'
import { pinToNotes, sourceOf } from '@/data/learn-notes'

type Placed = { range: Range; top: number; left: number }
type Watcher = { root: () => HTMLElement | null; set: (p: Placed | null) => void; shown: boolean }

const watchers = new Set<Watcher>()
let frame = 0

function place(w: Watcher, s: Selection | null): void {
  const root = w.root()
  if (!s || s.isCollapsed || !root || s.rangeCount === 0) return clear(w)
  const range = s.getRangeAt(0)
  const inMessage = (n: Node) => (n instanceof Element ? n : n.parentElement)?.closest('.message-content')
  if (!root.contains(range.commonAncestorContainer) || !inMessage(range.startContainer) || !inMessage(range.endContainer)) return clear(w)
  if (!s.toString().trim()) return clear(w)
  const at = quotePlace(range.getBoundingClientRect(), root.getBoundingClientRect(), window.innerWidth, window.innerHeight)
  if (!at) return clear(w)
  w.shown = true
  w.set({ range: range.cloneRange(), ...at })
}

function clear(w: Watcher): void {
  if (!w.shown) return
  w.shown = false
  w.set(null)
}

function update(e: Event): void {
  const a = document.activeElement as HTMLElement | null
  const focused = a && a !== document.body ? { tag: a.tagName, editable: a.isContentEditable } : null
  let shown = false
  for (const w of watchers) shown ||= w.shown
  if (quoteSkip(focused, null, shown)) return
  const s = document.getSelection()
  const anchor = s?.anchorNode ?? null
  const inside = anchor ? [...watchers].some((w) => w.root()?.contains(anchor)) : null
  if (quoteSkip(null, inside, shown)) return
  const kind = e.type === 'selectionchange' ? 'selectionchange' : e.type === 'resize' ? 'resize' : 'scrollend'
  let due = false
  for (const w of watchers) {
    const step = quoteStep(kind, !!s && !s.isCollapsed, w.shown)
    if (step === 'clear') clear(w)
    else if (step === 'place') due = true
  }
  if (!due || frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    const now = document.getSelection()
    for (const w of watchers) place(w, now)
  })
}

function watch(w: Watcher): () => void {
  if (!watchers.size) {
    document.addEventListener('selectionchange', update)
    window.addEventListener('scrollend', update, { capture: true, passive: true })
    window.addEventListener('resize', update)
  }
  watchers.add(w)
  return () => {
    watchers.delete(w)
    if (watchers.size) return
    document.removeEventListener('selectionchange', update)
    window.removeEventListener('scrollend', update, { capture: true })
    window.removeEventListener('resize', update)
    cancelAnimationFrame(frame)
    frame = 0
  }
}

export function QuoteSelection({ container, onQuote, label = 'Quote' }: { container: RefObject<HTMLElement | null>; onQuote: (quote: QuoteDetail) => void; label?: string }) {
  const [sel, setSel] = useState<Placed | null>(null)
  const [pin, setPin] = useState<'idle' | 'busy' | string>('idle')
  useEffect(() => watch({ root: () => container.current, set: setSel, shown: false }), [container])
  useEffect(() => setPin('idle'), [sel])
  const doPin = () => {
    if (!sel || pin === 'busy') return
    setPin('busy')
    pinToNotes(rangeMarkdown(sel.range), sourceOf(sel.range.startContainer)).then(
      () => {
        document.getSelection()?.removeAllRanges()
        setSel(null)
      },
      (e: unknown) => setPin(e instanceof Error ? e.message : String(e))
    )
  }
  useEffect(() => {
    if (!sel) return
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !e.altKey || e.code !== 'KeyP') return
      e.preventDefault()
      doPin()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  if (!sel) return null
  const failed = pin !== 'idle' && pin !== 'busy'
  return (
    <span className="quote-selection quote-selection-group" style={{ top: sel.top, left: sel.left }} onMouseDown={(e) => e.preventDefault()}>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={() => {
          onQuote({ text: rangeMarkdown(sel.range), from: messageSender(sel.range.startContainer) })
          document.getSelection()?.removeAllRanges()
          setSel(null)
        }}
      >
        <Icon name="chat" size={13} /> {label}
      </button>
      <button type="button" className="btn btn-secondary btn-sm" title={failed ? `Couldn’t pin: ${pin}. Click to retry` : 'Pin to Learn › Notes (⌥⌘P), with a link back to this message'} disabled={pin === 'busy'} onClick={doPin}>
        <Icon name="pin" size={13} /> {pin === 'busy' ? 'Pinning…' : failed ? 'Retry pin' : 'Pin to notes'}
      </button>
    </span>
  )
}
