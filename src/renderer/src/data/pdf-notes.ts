import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { usePersistentState } from '@/data/persist'
import { CONTEXT_ITEMS_EVENT } from '@/data/closed-cards'
import type { MenuItem } from '@/data/menu'
import { anchorAt, boxesOf, itemText, layerText, narrowLines, placeAnchor, pointAt, rangeOf, selectedSpan, snapWords, type ItemText, type PageItem } from '@/data/pdf-anchor'
import { repliedByAgent, type PdfAnchor, type PdfComment, type PdfCommentKind, type PdfCommentPlace } from '../../../shared/pdf-comments'

export interface PdfPoint {
  page: number
  x: number
  y: number
}

export interface SourceMark {
  id: string
  from: number
  to: number
  kind: PdfCommentKind
  text: string
}

export interface PdfNotes {
  path: string
  machine?: 'devbox'
  sourceLine?: (p: PdfPoint) => Promise<number | null>
  source?: string
  toSource?: (lines: [number, number], ask: boolean) => void
  onMarks?: (marks: SourceMark[]) => void
  focus?: { id: string; n: number } | null
}

export interface PdfDraft {
  anchor: PdfAnchor
  lines: [number, number] | null
  text: string
}

export type Spot = { page: number; start: number; end: number }

export interface MarkSpec {
  id: string
  kind: PdfCommentKind
  resolved: boolean
  replied?: boolean
  active: boolean
  anchor: PdfAnchor
}

export interface Sel {
  anchor: PdfAnchor
  from: PdfPoint
  to: PdfPoint
  x: number
  y: number
}

interface PageText {
  items: PageItem[]
  map: ItemText
  toView: (x: number, y: number) => number[]
}

export const linesLabel = (l: [number, number]) => (l[0] === l[1] ? `Line ${l[0]}` : `Lines ${l[0]}–${l[1]}`)
const short = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
const pageOf = (n: Node | null) => (n?.nodeType === Node.ELEMENT_NODE ? (n as Element) : n?.parentElement)?.closest<HTMLElement>('.pv-page') ?? null
const call = <T = unknown>(method: string, ...args: unknown[]) => window.neurath.call<T>(method, ...args)

async function readTexts(pdf: PDFDocumentProxy): Promise<PageText[]> {
  const out: PageText[] = []
  for (let i = 1; i <= pdf.numPages; i++) {
    const p = await pdf.getPage(i)
    const c = await p.getTextContent()
    const items = c.items.flatMap((it) => ('str' in it ? [it as unknown as PageItem] : []))
    const vp = p.getViewport({ scale: 1 })
    out.push({ items, map: itemText(items), toView: (x, y) => vp.convertToViewportPoint(x, y) })
  }
  return out
}

async function linesBetween(src: (p: PdfPoint) => Promise<number | null>, a: PdfPoint | null, b: PdfPoint | null): Promise<[number, number] | null> {
  const got = await Promise.all([a ? src(a).catch(() => null) : null, b ? src(b).catch(() => null) : null])
  const ls = got.filter((n): n is number => typeof n === 'number' && n > 0)
  return ls.length ? [Math.min(...ls), Math.max(...ls)] : null
}

export function usePdfNotes(o: {
  notes?: PdfNotes
  pdf: PDFDocumentProxy | null
  zoom: number
  memoryKey: string
  root: RefObject<HTMLDivElement | null>
  scroller: RefObject<HTMLDivElement | null>
  reveal: (p: PdfPoint) => void
}) {
  const { notes, pdf, zoom, memoryKey, root, scroller, reveal } = o
  const notesRef = useRef(notes)
  notesRef.current = notes
  const path = notes?.path
  const machine = notes?.machine
  const canAsk = !!notes?.toSource
  const [list, setList] = useState<PdfComment[] | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [spots, setSpots] = useState<Record<string, Spot | null>>({})
  const [panel, setPanel] = usePersistentState<boolean>('pdf.commentsShown', false)
  const [panelWidth, setPanelWidth] = usePersistentState<number | null>('pdf.commentsWidth', null)
  const [showResolved, setShowResolved] = usePersistentState<boolean>('pdf.showResolved', false)
  const [draft, setDraft] = usePersistentState<PdfDraft | null>(`pdf.commentDraft:${memoryKey}`, null)
  const [active, setActive] = useState<string | null>(null)
  const [draftAt, setDraftAt] = useState<{ x: number; y: number } | null>(null)
  const [pop, setPop] = useState<Sel | null>(null)
  const [toast, setToast] = useState<{ label: string; undo?: () => void; n: number } | null>(null)
  const textsFor = useRef(new WeakMap<PDFDocumentProxy, Promise<PageText[]>>())
  const lined = useRef(new WeakMap<PDFDocumentProxy, Set<string>>())
  const say = (label: string, undo?: () => void) => setToast((t) => ({ label, undo, n: (t?.n ?? 0) + 1 }))

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast((x) => (x?.n === toast.n ? null : x)), toast.undo ? 8000 : 4000)
    return () => clearTimeout(t)
  }, [toast])

  const pageTexts = useCallback((p: PDFDocumentProxy) => {
    let t = textsFor.current.get(p)
    if (!t) textsFor.current.set(p, (t = readTexts(p)))
    return t
  }, [])

  const reload = useCallback(async () => {
    if (!path) return
    try {
      setList(await call<PdfComment[]>('pdfComments.list', path, machine))
      setListError(null)
    } catch (e) {
      setListError(short(e))
    }
  }, [path, machine])
  useEffect(() => {
    setList(null)
    setSpots({})
  }, [path, machine])
  useEffect(() => {
    void reload()
  }, [reload, pdf])
  useEffect(() => {
    if (!path) return
    const f = () => void reload()
    window.addEventListener('focus', f)
    return () => window.removeEventListener('focus', f)
  }, [path, reload])

  useEffect(() => {
    if (!pdf || !list || !path) return
    let alive = true
    void (async () => {
      const pages = await pageTexts(pdf).catch(() => null)
      if (!alive || !pages) return
      const strs = pages.map((p) => p.map.text)
      const next: Record<string, Spot | null> = {}
      for (const c of list) next[c.id] = placeAnchor(strs, c.anchor)
      setSpots(next)
      const done = lined.current.get(pdf) ?? new Set<string>()
      lined.current.set(pdf, done)
      const src = notesRef.current?.sourceLine
      const places: PdfCommentPlace[] = []
      const seen: string[] = []
      for (const c of list) {
        if (done.has(c.id)) continue
        seen.push(c.id)
        const s = next[c.id]
        let lines = c.lines
        if (s && src) {
          const pg = pages[s.page - 1]
          const pt = (at: number): PdfPoint | null => {
            const q = pointAt(pg.items, pg.map, at, pg.toView)
            return q ? { page: s.page, ...q } : null
          }
          const got = await linesBetween(src, pt(s.start), pt(s.end - 1))
          const text = notesRef.current?.source
          lines = (got && text ? narrowLines(text, got, c.anchor.quote) : got) ?? c.lines
          if (!alive) return
        }
        if ((s && s.page !== c.anchor.page) || !s !== c.orphaned || JSON.stringify(lines) !== JSON.stringify(c.lines)) places.push({ id: c.id, page: s?.page, lines, orphaned: !s })
      }
      if (!alive) return
      if (places.length) {
        try {
          await call('pdfComments.place', path, machine, places)
        } catch {
          return
        }
        if (!alive) return
        setList((l) =>
          l &&
          l.map((c) => {
            const p = places.find((x) => x.id === c.id)
            return p ? { ...c, lines: p.lines ?? null, orphaned: p.orphaned, anchor: { ...c.anchor, page: p.page ?? c.anchor.page } } : c
          })
        )
      }
      for (const id of seen) done.add(id)
    })()
    return () => {
      alive = false
    }
  }, [pdf, list, path, machine, pageTexts])

  useEffect(() => {
    notesRef.current?.onMarks?.((list ?? []).filter((c) => c.lines && !c.orphaned && !c.resolved).map((c) => ({ id: c.id, from: c.lines![0], to: c.lines![1], kind: c.kind, text: c.text || c.anchor.quote })))
  }, [list])

  const readSel = (): Sel | null => {
    const sel = document.getSelection()
    const el = root.current
    if (!sel || sel.isCollapsed || !sel.rangeCount || !el) return null
    const range = sel.getRangeAt(0)
    const box = pageOf(range.startContainer)
    if (!box || !scroller.current?.contains(box)) return null
    const layer = box.querySelector<HTMLElement>('.textLayer')
    if (!layer) return null
    const map = layerText(layer)
    const raw = selectedSpan(map, range)
    if (!raw) return null
    const span = snapWords(map.text, raw)
    const pageNo = Number(box.dataset.page)
    const rects = boxesOf(map, span, box.getBoundingClientRect(), zoom)
    const snapped = rangeOf(map, span)
    if (snapped && (span.start !== raw.start || span.end !== raw.end)) {
      sel.removeAllRanges()
      sel.addRange(snapped)
    }
    const r = snapped?.getBoundingClientRect()
    if (!rects.length || !r) return null
    const first = rects[0]
    const last = rects[rects.length - 1]
    const b = el.getBoundingClientRect()
    return {
      anchor: anchorAt(map.text, span, pageNo),
      from: { page: pageNo, x: first.x + 1, y: first.y + first.h / 2 },
      to: { page: pageNo, x: last.x + last.w - 1, y: last.y + last.h / 2 },
      x: Math.max(8, Math.min(r.left + r.width / 2 - b.left, b.width - 8)),
      y: r.top - b.top > 80 ? r.top - b.top - 38 : r.bottom - b.top + 6
    }
  }

  const linesOf = (s: Sel) => {
    const src = notesRef.current?.sourceLine
    const text = notesRef.current?.source
    return src ? linesBetween(src, s.from, s.to).then((l) => (l && text ? narrowLines(text, l, s.anchor.quote) : l)) : Promise.resolve(null)
  }

  const remove = (c: PdfComment) => {
    if (!path) return
    setList((l) => l && l.filter((x) => x.id !== c.id))
    call('pdfComments.update', path, machine, c.id, { deleted: true }).then(
      () =>
        say(c.kind === 'highlight' && !c.text ? 'Highlight removed' : 'Comment deleted', () => {
          void call('pdfComments.update', path, machine, c.id, { deleted: false }).then(reload, (e: unknown) => say(`Couldn’t restore it: ${short(e)}`))
        }),
      (e: unknown) => {
        say(`Couldn’t delete: ${short(e)}`)
        void reload()
      }
    )
  }

  const update = async (c: PdfComment, patch: { text?: string; resolved?: boolean }) => {
    if (!path) return
    const n = await call<PdfComment>('pdfComments.update', path, machine, c.id, patch)
    setList((l) => l && l.map((x) => (x.id === c.id ? n : x)))
  }

  const added = (c: PdfComment) => {
    if (pdf) lined.current.get(pdf)?.add(c.id)
    setList((l) => [...(l ?? []), c])
    setActive(c.id)
  }

  const highlight = async (s: Sel) => {
    if (!path) return
    setPop(null)
    document.getSelection()?.removeAllRanges()
    try {
      const c = await call<PdfComment>('pdfComments.add', path, machine, { kind: 'highlight', anchor: s.anchor, lines: await linesOf(s) })
      added(c)
      say('Highlighted', () => remove(c))
    } catch (e) {
      say(`Couldn’t highlight: ${short(e)}`)
    }
  }

  const comment = async (s: Sel) => {
    setPop(null)
    document.getSelection()?.removeAllRanges()
    setDraftAt({ x: s.x, y: s.y })
    setDraft({ anchor: s.anchor, lines: null, text: '' })
    const lines = await linesOf(s)
    if (lines) setDraft((d) => (d && d.anchor.quote === s.anchor.quote && d.anchor.prefix === s.anchor.prefix ? { ...d, lines } : d))
  }

  const ask = async (s: Sel) => {
    const to = notesRef.current?.toSource
    setPop(null)
    if (!to) return say('Ask edits a .tex: open the .tex to see this PDF beside its source')
    say('Finding the source lines…')
    const lines = await linesOf(s)
    if (!lines) return say('No source line for that selection in this .tex')
    setToast(null)
    to(lines, true)
  }

  const post = async (d: PdfDraft) => {
    if (!path) return
    const c = await call<PdfComment>('pdfComments.add', path, machine, { kind: 'comment', text: d.text, anchor: d.anchor, lines: d.lines })
    setDraft(null)
    added(c)
  }

  const revealComment = async (c: PdfComment) => {
    setActive(c.id)
    const s = spots[c.id]
    if (!s || !pdf) return
    const pages = await pageTexts(pdf).catch(() => null)
    const pg = pages?.[s.page - 1]
    const q = pg && pointAt(pg.items, pg.map, s.start, pg.toView)
    if (q) reveal({ page: s.page, x: q.x, y: q.y })
  }

  const act = useRef({ readSel, highlight, comment, ask, pop })
  act.current = { readSel, highlight, comment, ask, pop }

  useEffect(() => {
    if (!path) return
    const onKey = (e: KeyboardEvent) => {
      const a = act.current
      const mod = e.metaKey || e.ctrlKey
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        const s = a.readSel()
        if (!s) return
        e.preventDefault()
        e.stopPropagation()
        void a.ask(s)
        return
      }
      if (!a.pop || mod || e.altKey) return
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable="true"]')) return
      const k = e.key.toLowerCase()
      if (k === 'escape') {
        e.preventDefault()
        setPop(null)
      } else if (k === 'h' || k === 'c') {
        e.preventDefault()
        e.stopPropagation()
        void (k === 'h' ? a.highlight(a.pop) : a.comment(a.pop))
      }
    }
    const onCopy = (e: ClipboardEvent) => {
      const sel = document.getSelection()
      const el = root.current
      if (!sel || sel.isCollapsed || !sel.rangeCount || !el?.contains(sel.anchorNode)) return
      const box = pageOf(sel.getRangeAt(0).startContainer)
      const layer = box?.querySelector<HTMLElement>('.textLayer')
      if (!layer) return
      const map = layerText(layer)
      const span = selectedSpan(map, sel.getRangeAt(0))
      if (!span || !e.clipboardData) return
      e.preventDefault()
      e.clipboardData.setData('text/plain', map.text.slice(span.start, span.end).replace(/\s+/g, ' ').trim())
    }
    document.addEventListener('copy', onCopy, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('copy', onCopy, true)
    }
  }, [path])

  useEffect(() => {
    const el = root.current
    if (!el || !path) return
    const addItems = (e: Event) => {
      const a = act.current
      const s = a.readSel()
      if (!s) return
      const items: MenuItem[] = [
        { label: 'Highlight', key: 'h', run: () => void a.highlight(s) },
        { label: 'Comment…', key: 'c', run: () => void a.comment(s) },
        { label: 'Ask to edit the source', key: 'k', hint: '⌘K', disabled: canAsk ? undefined : 'Ask edits a .tex; open the .tex to see this PDF beside its source', run: () => void a.ask(s) }
      ]
      ;(e as CustomEvent<{ items: MenuItem[] }>).detail.items.push(...items)
    }
    el.addEventListener(CONTEXT_ITEMS_EVENT, addItems)
    return () => el.removeEventListener(CONTEXT_ITEMS_EVENT, addItems)
  }, [path, canAsk, root])

  useEffect(() => {
    if (!pop) return
    const f = () => {
      const s = document.getSelection()
      if (!s || s.isCollapsed) setPop(null)
    }
    document.addEventListener('selectionchange', f)
    return () => document.removeEventListener('selectionchange', f)
  }, [pop])

  const focusN = notes?.focus?.n
  useEffect(() => {
    const f = notesRef.current?.focus
    if (!f) return
    setPanel(true)
    const c = list?.find((x) => x.id === f.id)
    if (c) void revealComment(c)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusN])

  const onMouseUp = () => {
    if (!path) return
    requestAnimationFrame(() => setPop(act.current.readSel()))
  }

  const marksByPage = useMemo(() => {
    const out = new Map<number, MarkSpec[]>()
    for (const c of list ?? []) {
      const s = spots[c.id]
      if (!s || (c.resolved && !showResolved)) continue
      const m = out.get(s.page) ?? []
      m.push({ id: c.id, kind: c.kind, resolved: !!c.resolved, replied: repliedByAgent(c), active: c.id === active, anchor: c.anchor })
      out.set(s.page, m)
    }
    return out
  }, [list, spots, showResolved, active])

  const onMark = useCallback(
    (id: string) => {
      setActive(id)
      setPanel(true)
    },
    [setPanel]
  )

  return {
    on: !!path,
    canAsk,
    list,
    listError,
    reload,
    spots,
    panel,
    setPanel,
    panelWidth,
    setPanelWidth,
    showResolved,
    setShowResolved,
    draft,
    setDraft,
    draftAt,
    active,
    pop,
    setPop,
    toast,
    setToast,
    highlight,
    comment,
    ask,
    post,
    update,
    remove,
    revealComment,
    toSource: canAsk ? (l: [number, number]) => notesRef.current?.toSource?.(l, false) : undefined,
    marksByPage,
    onMark,
    onMouseUp,
    open: (list ?? []).filter((c) => c.kind === 'comment' && !c.resolved).length
  }
}
