import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Icon } from '@/components/icons'
import type { Provider, SearchMatch } from '../../../shared/sessions'
import { requestReveal } from '@/data/reveal'

type Hit = Omit<SearchMatch, 'field'> & { field: SearchMatch['field'] | 'label' }

const FIELD: Record<Hit['field'], string> = { text: 'message', output: 'tool output', args: 'tool call', attachment: 'attachment name', label: 'name or title' }

export function FindBar({
  source,
  scroller,
  firstIndex,
  showFrom,
  showAround,
  initialQuery,
  onClose
}: {
  source: { provider: Provider; id: string }
  scroller: RefObject<HTMLDivElement | null>
  firstIndex: number
  showFrom: (index: number) => void
  showAround?: (index: number) => unknown
  initialQuery?: string
  onClose: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState(initialQuery ?? '')
  const [matches, setMatches] = useState<SearchMatch[] | null>(null)
  const [picked, setPicked] = useState(LAST)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    input.current?.focus()
    input.current?.select()
    return () => {
      const lost = !document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected
      if (lost && before?.isConnected) before.focus()
    }
  }, [])
  const stepRef = useRef<(by: number) => void>(() => {})
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'g')) return
      const pane = input.current?.closest('[data-find-pane]')
      if (pane && document.activeElement !== document.body && !pane.contains(document.activeElement)) return
      e.preventDefault()
      stepRef.current(e.shiftKey ? -1 : 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    const q = query.trim()
    if (!q) {
      setMatches(null)
      return
    }
    let alive = true
    const key = `${source.provider}:${source.id}:${q.toLowerCase()}`
    const known = answered.get(key)
    if (known) {
      setMatches(known)
      setPicked(LAST)
    }
    const t = setTimeout(() => {
      window.neurath.sessions.search(source.provider, source.id, q).then(
        (m) => {
          remember(key, m)
          if (!alive || (known && sameMatches(known, m))) return
          setError(null)
          setMatches(m)
          setPicked(LAST)
        },
        (e: Error) => alive && setError(e.message)
      )
    }, known ? 0 : SEARCH_DELAY_MS)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [query, source.provider, source.id])

  const [labels, setLabels] = useState<Hit[]>([])
  useEffect(() => {
    const q = query.trim()
    const box = scroller.current
    if (!q || !box) return setLabels([])
    let t = 0
    let seen: string | null = null
    const scan = () => {
      const reg = registry()
      const H = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
      if (reg?.has('find-hit') && H) reg.set('find-hit', new H(...occurrences(box, q)))
      const found = labelHits(box, q)
      const sig = found.map(hitKey).join('|')
      if (sig !== seen) {
        seen = sig
        setLabels(found)
      }
    }
    scan()
    const watch = new MutationObserver(() => {
      if (!t) t = window.setTimeout(() => ((t = 0), scan()), 300)
    })
    watch.observe(box, { childList: true, subtree: true, characterData: true })
    return () => {
      watch.disconnect()
      clearTimeout(t)
    }
  }, [query, matches])
  const all = useMemo<Hit[] | null>(() => (matches ? [...matches, ...labels].sort((a, b) => a.index - b.index || (a.field === 'label' ? 0 : 1) - (b.field === 'label' ? 0 : 1) || a.offset - b.offset) : null), [matches, labels])
  const shownKey = useRef<string | null>(null)
  const lastMatches = useRef(matches)
  useEffect(() => {
    if (!all) return
    if (lastMatches.current !== matches) {
      lastMatches.current = matches
      setPicked(LAST)
      return
    }
    const at = shownKey.current ? all.findIndex((h) => hitKey(h) === shownKey.current) : -1
    if (at >= 0) setPicked(at)
    else setPicked((c) => (c < 0 ? c : Math.min(c, Math.max(0, all.length - 1))))
  }, [all])
  const current = picked < 0 ? Math.max(0, (all?.length ?? 0) - 1) : picked
  const match = all?.[current]
  const key = match ? hitKey(match) : null
  const [nav, setNav] = useState(0)
  useEffect(() => {
    if (key === shownKey.current && key !== null) return
    shownKey.current = key
    setNav((n) => n + 1)
  }, [key])
  useEffect(() => {
    if (!match) {
      requestReveal(null)
      return clearHighlight()
    }
    if (match.index < firstIndex) {
      showFrom(match.index)
      return
    }
    showAround?.(match.index)
    requestReveal(match.field === 'label' ? null : { index: match.index, field: match.field, end: match.offset + match.length })
    let cancelWait = () => {}
    const nth = (all ?? []).filter((m) => m.index === match.index && m.field === match.field && m.offset < match.offset).length
    const q = query.trim()
    let frame = 0
    let settling = 0
    let placedAt = -1
    let tries = 0
    const place = (row: HTMLElement, range: Range | undefined, first: boolean) => {
      for (const el of scroller.current?.querySelectorAll('[data-find-hit]') ?? []) {
        if (el === row && !first) continue
        el.removeAttribute('data-find-hit')
        el.removeAttribute('data-find-pulse')
      }
      row.setAttribute('data-find-hit', '')
      const reg = registry()
      const H = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
      if (reg && H) {
        reg.set('find-hit', new H(...occurrences(scroller.current!, q)))
        if (range) reg.set('find-current', new H(range))
        else reg.delete('find-current')
      }
      const target = range ?? row
      const before = scroller.current!.scrollTop
      if (!row.getBoundingClientRect().height || !range?.getBoundingClientRect().height) row.scrollIntoView({ block: 'center' })
      scrollTo(scroller.current!, range?.getBoundingClientRect().height ? target : row)
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const slid = first && !still && slideIn(scroller.current!, scroller.current!.scrollTop - before)
      if (first) pulse(row)
      cancelAnimationFrame(settling)
      cancelWait()
      let checks = 0
      const settle = () => {
        const box = scroller.current?.getBoundingClientRect()
        const r = target.getBoundingClientRect()
        const inView = box && r.height > 0 && r.top >= box.top && r.bottom <= box.bottom
        if (!inView) scrollTo(scroller.current!, target)
        if (!inView || checks < 3) if (++checks < 60) settling = requestAnimationFrame(settle)
      }
      if (!slid) settling = requestAnimationFrame(settle)
      else {
        const t = window.setTimeout(() => (settling = requestAnimationFrame(settle)), slid)
        cancelWait = () => clearTimeout(t)
      }
    }
    const find = () => {
      tries++
      const rows = [...(scroller.current?.querySelectorAll<HTMLElement>(`[data-index="${match.index}"]`) ?? [])]
      const found = rows.map((r) => ({ row: r, range: fieldRanges(r, match.field, q)[nth] })).find((f) => f.range)
      const row = found?.row ?? rows[0]
      if (row) {
        const range = found?.range
        if (range || placedAt < 0) place(row, range, placedAt < 0)
        if (placedAt < 0) placedAt = tries
        if (range || tries - placedAt > RANGE_GRACE_FRAMES) return
      }
      frame = requestAnimationFrame(find)
    }
    find()
    return () => {
      cancelAnimationFrame(frame)
      cancelAnimationFrame(settling)
      cancelWait()
    }
  }, [nav, firstIndex])
  useEffect(
    () => () => {
      requestReveal(null)
      clearHighlight()
      for (const el of scroller.current?.querySelectorAll('[data-find-hit]') ?? []) {
        el.removeAttribute('data-find-hit')
        el.removeAttribute('data-find-pulse')
      }
    },
    []
  )

  const step = (by: number) => all?.length && setPicked((c) => ((c < 0 ? all.length - 1 : c) + by + all.length) % all.length)
  stepRef.current = step
  return (
    <div className="find-bar" role="search">
      <Icon name="search" size={13} />
      <input
        className="input-bare"
        ref={input}
        aria-label="Find in this conversation"
        placeholder="Find in this conversation"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            step(e.shiftKey ? -1 : 1)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            onClose()
          }
        }}
      />
      <span className="find-count" aria-live="polite">
        {error ? error : all === null ? '' : all.length ? `${current + 1} of ${all.length}${matches && matches.length >= 1000 ? '+' : ''}` : 'No matches'}
      </span>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => step(-1)} disabled={!all?.length} aria-label="Previous match" title="Previous match (⇧Enter, ⇧⌘G)">
        <span className="find-up">
          <Icon name="chevronDown" size={13} />
        </span>
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => step(1)} disabled={!all?.length} aria-label="Next match" title="Next match (Enter, ⌘G)">
        <Icon name="chevronDown" size={13} />
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close find" title="Close (Esc)">
        <Icon name="close" size={13} />
      </button>
      {match && (
        <span className="find-snippet">
          In a {FIELD[match.field]}: {match.field === 'label' ? '' : '…'}{match.snippet.slice(0, match.at)}
          <mark>{match.snippet.slice(match.at, match.at + match.length)}</mark>
          {match.snippet.slice(match.at + match.length)}{match.field === 'label' ? '' : '…'}
        </span>
      )}
    </div>
  )
}

const FIELD_SELECTOR: Record<SearchMatch['field'], string> = {
  text: '.message-content, .t-event',
  output: '.t-out-text',
  args: '.t-term-code, .t-raw pre',
  attachment: '.att-list'
}

const LABEL_SELECTOR = '.t-msg-label, .t-send-head, .task-line, .task-card-title'

const hitKey = (h: Hit) => `${h.index}:${h.field}:${h.offset}`

const LAST = -1
const SEARCH_DELAY_MS = 60
const RANGE_GRACE_FRAMES = 180
const ANSWERS_KEPT = 50
const answered = new Map<string, SearchMatch[]>()

function remember(key: string, m: SearchMatch[]): void {
  answered.delete(key)
  answered.set(key, m)
  if (answered.size > ANSWERS_KEPT) answered.delete(answered.keys().next().value!)
}

const sameMatches = (a: SearchMatch[], b: SearchMatch[]) => a.length === b.length && a.every((m, i) => hitKey(m) === hitKey(b[i]))

function labelRanges(row: HTMLElement, q: string): Range[] {
  const own = [...row.querySelectorAll<HTMLElement>(LABEL_SELECTOR)].filter((el) => el.closest('[data-index]') === row && !el.parentElement?.closest(LABEL_SELECTOR))
  return own.flatMap((el) => occurrences(el, q))
}

function fieldRanges(row: HTMLElement, field: Hit['field'], q: string): Range[] {
  if (field === 'label') return labelRanges(row, q)
  const el = row.querySelector<HTMLElement>(FIELD_SELECTOR[field])
  return el ? occurrences(el, q) : occurrences(row, q).filter((r) => !r.startContainer.parentElement?.closest(LABEL_SELECTOR))
}

function labelHits(box: HTMLElement, q: string): Hit[] {
  const hits: Hit[] = []
  for (const row of box.querySelectorAll<HTMLElement>('[data-index]')) {
    const index = Number(row.dataset.index)
    if (!Number.isInteger(index)) continue
    labelRanges(row, q).forEach((r, k) => {
      const label = r.startContainer.parentElement?.closest<HTMLElement>(LABEL_SELECTOR)
      const { snippet, at } = label ? shownText(label, r) : { snippet: r.toString(), at: 0 }
      hits.push({ index, field: 'label', offset: k, length: q.length, at, snippet })
    })
  }
  return hits
}

function shownText(label: HTMLElement, hit: Range): { snippet: string; at: number } {
  let snippet = ''
  let at = 0
  const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = (node.textContent ?? '').replace(/\s+/g, ' ')
    if (!text.trim() || node.parentElement?.closest('.sr-only')) continue
    if (snippet && !snippet.endsWith(' ') && !text.startsWith(' ')) snippet += ' '
    if (node === hit.startContainer) at = snippet.length + hit.startOffset
    snippet += text
  }
  return { snippet, at }
}

function occurrences(root: HTMLElement, query: string): Range[] {
  if (!query) return []
  const q = query.toLowerCase()
  const ranges: Range[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('.sr-only')) continue
    const text = node.textContent?.toLowerCase() ?? ''
    for (let at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + q.length)) {
      const r = document.createRange()
      r.setStart(node, at)
      r.setEnd(node, at + q.length)
      ranges.push(r)
    }
  }
  return ranges
}

type HighlightRegistry = Map<string, unknown>
const registry = () => (CSS as unknown as { highlights?: HighlightRegistry }).highlights

function clearHighlight(): void {
  registry()?.delete('find-hit')
  registry()?.delete('find-current')
}

const SLIDE_SPAN = 0.3
const SLIDE_MAX_MS = 200

function slideIn(scroller: HTMLElement, by: number): number {
  const span = scroller.clientHeight * SLIDE_SPAN
  const from = Math.max(-span, Math.min(span, by))
  if (Math.abs(from) < 4) return 0
  const css = getComputedStyle(document.documentElement)
  const dur = Math.min(SLIDE_MAX_MS, (parseFloat(css.getPropertyValue('--dur')) || 160) * 1.25)
  const easing = css.getPropertyValue('--ease').trim() || 'ease-out'
  const top = scroller.getBoundingClientRect().top
  const bottom = top + scroller.clientHeight
  for (const el of scroller.children) {
    const r = el.getBoundingClientRect()
    if (r.bottom < top - span || r.top > bottom + span) continue
    el.animate([{ transform: `translateY(${from}px)` }, { transform: 'none' }], { duration: dur, easing })
  }
  return dur
}

function scrollTo(scroller: HTMLElement, target: Range | HTMLElement): void {
  const offset = (box: HTMLElement) => {
    const rect = target.getBoundingClientRect()
    const area = box.getBoundingClientRect()
    return rect.top - area.top - box.clientHeight / 2 + rect.height / 2
  }
  let el: HTMLElement | null = target instanceof Range ? target.startContainer.parentElement : target.parentElement
  while (el && el !== scroller) {
    const style = getComputedStyle(el)
    if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight) el.scrollTo({ top: el.scrollTop + offset(el), behavior: 'auto' })
    el = el.parentElement
  }
  scroller.scrollTo({ top: scroller.scrollTop + offset(scroller), behavior: 'auto' })
}

function pulse(row: HTMLElement): void {
  row.removeAttribute('data-find-pulse')
  void row.offsetWidth
  row.setAttribute('data-find-pulse', '')
}
