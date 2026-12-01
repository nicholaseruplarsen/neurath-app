import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import rendererUrl from 'pdfjs-dist/build/pdf.renderer.min.mjs?url'
import { Icon } from '@/components/icons'
import { PaneResizer } from '@/components/PaneResizer'
import { DraftCard, PdfCommentsPanel } from '@/components/PdfComments'
import { OverlayScrollbar } from '@/components/OverlayScrollbar'
import { useFindShortcut } from '@/data/find'
import { PdfPage, type PageSize } from '@/components/PdfPage'
import { usePersistentState } from '@/data/persist'
import { usePdfNotes, type MarkSpec, type PdfNotes, type PdfPoint } from '@/data/pdf-notes'
import { destPoint, type PageLink } from '@/data/pdf-links'
import { placeAt } from '@/data/pdf-render'
import '@/styles/pdf-view.css'
import '@/styles/notes-comments.css'

export type { PdfNotes, PdfPoint, SourceMark } from '@/data/pdf-notes'

GlobalWorkerOptions.workerSrc = workerUrl
GlobalWorkerOptions.rendererSrc = rendererUrl

const GAP = 12
const MIN_ZOOM = 0.25
const MAX_ZOOM = 5

export interface PdfViewHandle {
  reveal: (p: PdfPoint & { w?: number; h?: number }) => void
}

interface Place {
  page: number
  frac: number
  left: number
}

const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
const NO_MARKS: MarkSpec[] = []

function readPlace(key: string): Place | null {
  try {
    const p = JSON.parse(localStorage.getItem(`neurath.pdf.${key}`) ?? 'null') as Place | null
    return p && Number.isFinite(p.page) ? p : null
  } catch {
    return null
  }
}

export const PdfView = forwardRef<PdfViewHandle, {
  data: Uint8Array
  name: string
  memoryKey: string
  onPointClick?: (p: PdfPoint) => void
  notes?: PdfNotes
}>(function PdfView({ data, name, memoryKey, onPointClick, notes }, handle) {
  const root = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const col = useRef<HTMLDivElement>(null)
  const pinch = useRef<{ scale: number; ox: number; oy: number; vx: number; vy: number; timer: number } | null>(null)
  const anchor = useRef<{ ox: number; oy: number; vx: number; vy: number; r: number } | null>(null)
  const [doc, setDoc] = useState<{ pdf: PDFDocumentProxy; sizes: PageSize[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [stored, setZoom] = usePersistentState<number | 'fit'>('pdf.zoom', 'fit')
  const [width, setWidth] = useState(0)
  const page = useRef(1)
  const pageInput = useRef<HTMLInputElement>(null)
  const showPage = useCallback((n: number) => {
    page.current = n
    const el = pageInput.current
    if (el && document.activeElement !== el) el.value = String(n)
  }, [])
  const [flash, setFlash] = useState<{ page: number; x: number; y: number; w: number; h: number; n: number } | null>(null)
  const place = useRef<Place | null>(readPlace(memoryKey))
  const docRef = useRef(doc)
  docRef.current = doc

  useEffect(() => {
    let alive = true
    let made: PDFDocumentProxy | null = null
    const task = getDocument({ data: data.slice() })
    task.promise.then(
      async (pdf) => {
        made = pdf
        const sizes: PageSize[] = []
        for (let i = 1; i <= pdf.numPages; i++) {
          const vp = (await pdf.getPage(i)).getViewport({ scale: 1 })
          sizes.push({ w: vp.width, h: vp.height })
        }
        if (!alive) return void pdf.loadingTask.destroy()
        setError(null)
        setDoc((old) => {
          if (old) setTimeout(() => void old.pdf.loadingTask.destroy(), 2000)
          return { pdf, sizes }
        })
      },
      (e: Error) => alive && setError(e.message)
    )
    return () => {
      alive = false
      if (!made) void task.destroy()
    }
  }, [data])

  useEffect(() => () => void docRef.current?.pdf.loadingTask.destroy(), [])

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const widest = doc ? Math.max(...doc.sizes.map((s) => s.w)) : 612
  const fit = width > 0 ? clampZoom((width - 2 * GAP) / widest) : 1
  const zoom = stored === 'fit' ? fit : clampZoom(stored)
  const tops = useMemo(() => {
    const out: number[] = []
    let y = GAP
    for (const s of doc?.sizes ?? []) {
      out.push(y)
      y += Math.round(s.h * zoom) + GAP
    }
    return out
  }, [doc, zoom])

  const reveal = useCallback(
    (p: PdfPoint & { w?: number; h?: number }) => {
      const el = scroller.current
      const d = docRef.current
      if (!el || !d || p.page < 1 || p.page > d.sizes.length) return
      const top = tops[p.page - 1] + p.y * zoom
      el.scrollTo({ top: Math.max(0, top - el.clientHeight / 3), behavior: 'smooth' })
      setFlash((f) => ({ page: p.page, x: p.x, y: p.y, w: p.w ?? 0, h: p.h ?? 0, n: (f?.n ?? 0) + 1 }))
    },
    [tops, zoom]
  )
  useImperativeHandle(handle, () => ({ reveal }), [reveal])
  const onLink = useCallback(
    (l: PageLink) => {
      if (l.url) return void window.open(l.url, '_blank')
      const pdf = docRef.current?.pdf
      if (pdf)
        void destPoint(pdf, l.dest).then((p) => {
          const el = scroller.current
          if (!p || !el || p.page > tops.length) return
          el.scrollTo({ top: Math.max(0, tops[p.page - 1] + p.y * zoom - 24) })
        })
    },
    [tops, zoom]
  )

  const nt = usePdfNotes({ notes, pdf: doc?.pdf ?? null, zoom, memoryKey, root, scroller, reveal })
  const { setPop } = nt
  const popOpen = useRef(false)
  popOpen.current = nt.pop !== null

  const remember = useCallback(() => {
    const el = scroller.current
    if (popOpen.current) setPop(null)
    const d = docRef.current
    if (!el || !d) return
    const p = placeAt(tops, d.sizes.map((s) => Math.round(s.h * zoom) + GAP), el.scrollTop, el.scrollLeft)
    if (!p) return
    place.current = p
    if (p.page !== page.current) showPage(p.page)
    try {
      localStorage.setItem(`neurath.pdf.${memoryKey}`, JSON.stringify(p))
    } catch {
    }
  }, [tops, zoom, memoryKey, setPop, showPage])

  useLayoutEffect(() => {
    const el = scroller.current
    const p = place.current
    const a = anchor.current
    if (el && col.current) col.current.style.transform = ''
    if (el && a && col.current) {
      anchor.current = null
      const sr = el.getBoundingClientRect()
      const cr = col.current.getBoundingClientRect()
      el.scrollLeft = cr.left - sr.left + el.scrollLeft + a.ox * a.r - a.vx
      el.scrollTop = cr.top - sr.top + el.scrollTop + a.oy * a.r - a.vy
      return
    }
    if (!el || !doc || !p) return
    const i = Math.min(p.page, doc.sizes.length) - 1
    el.scrollTop = tops[i] + p.frac * (Math.round(doc.sizes[i].h * zoom) + GAP)
    el.scrollLeft = p.left
    showPage(i + 1)
  }, [doc, tops, zoom, showPage])

  const zoomBy = (f: number) => setZoom(clampZoom(Math.round(zoom * f * 100) / 100))

  const zoomNow = useRef(zoom)
  zoomNow.current = zoom
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || !col.current) return
      e.preventDefault()
      const z = zoomNow.current
      let g = pinch.current
      if (!g) {
        const sr = el.getBoundingClientRect()
        const cr = col.current.getBoundingClientRect()
        g = { scale: 1, ox: e.clientX - cr.left, oy: e.clientY - cr.top, vx: e.clientX - sr.left, vy: e.clientY - sr.top, timer: 0 }
        pinch.current = g
        col.current.style.transformOrigin = `${g.ox}px ${g.oy}px`
      }
      g.scale = clampZoom(z * g.scale * Math.exp(-e.deltaY * 0.01)) / z
      col.current.style.transform = `scale(${g.scale})`
      window.clearTimeout(g.timer)
      g.timer = window.setTimeout(() => {
        const done = pinch.current
        pinch.current = null
        if (!done) return
        const next = clampZoom(Math.round(z * done.scale * 100) / 100)
        anchor.current = { ox: done.ox, oy: done.oy, vx: done.vx, vy: done.vy, r: next / z }
        if (next === z && col.current) {
          anchor.current = null
          col.current.style.transform = ''
        } else setZoom(next)
      }, 140)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [doc, setZoom])

  const [find, setFind] = useState<{ q: string; at: number } | null>(null)
  const [texts, setTexts] = useState<string[] | null>(null)
  const findInput = useRef<HTMLInputElement>(null)
  useEffect(() => setTexts(null), [doc])
  useEffect(() => {
    if (!find || texts || !doc) return
    let alive = true
    void Promise.all(
      Array.from({ length: doc.pdf.numPages }, (_, i) =>
        doc.pdf.getPage(i + 1).then((p) => p.getTextContent()).then((c) => c.items.map((it) => ('str' in it ? it.str : '')).join(' ').toLowerCase())
      )
    ).then((t) => alive && setTexts(t), () => alive && setTexts([]))
    return () => {
      alive = false
    }
  }, [find, texts, doc])
  const hits = useMemo(() => {
    const q = find?.q.trim().toLowerCase()
    if (!q || !texts) return []
    const out: number[] = []
    texts.forEach((t, i) => {
      let at = t.indexOf(q)
      while (at >= 0) {
        out.push(i + 1)
        at = t.indexOf(q, at + q.length)
      }
    })
    return out
  }, [find?.q, texts])
  const goHit = (at: number) => {
    if (!hits.length || !find) return
    const n = ((at % hits.length) + hits.length) % hits.length
    setFind({ ...find, at: n })
    const el = scroller.current
    if (el) el.scrollTo({ top: tops[hits[n] - 1] - GAP, behavior: 'smooth' })
  }
  const openFindBar = useCallback(() => {
    setFind((f) => f ?? { q: '', at: 0 })
    requestAnimationFrame(() => findInput.current?.select())
  }, [])
  useFindShortcut(openFindBar, root)
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      e.stopPropagation()
      openFindBar()
    }
  }

  const [pageDraft, setPageDraft] = useState<string | null>(null)
  const goPage = (n: number) => {
    const el = scroller.current
    if (!el || !doc) return
    const i = Math.min(Math.max(1, Math.round(n)), doc.sizes.length) - 1
    el.scrollTo({ top: tops[i] - GAP })
  }

  const onClick = (e: ReactMouseEvent) => {
    if (!onPointClick || !(e.metaKey || e.ctrlKey)) return
    const target = (e.target as HTMLElement).closest<HTMLElement>('.pv-page')
    if (!target) return
    const r = target.getBoundingClientRect()
    e.preventDefault()
    onPointClick({ page: Number(target.dataset.page), x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom })
  }

  const { on, canAsk, panel, setPanel, open, pop, toast, setToast } = nt
  const total = doc?.sizes.length ?? 0
  const q = find?.q.trim().toLowerCase() ?? ''
  return (
    <div className="pv" ref={root} onKeyDown={onKeyDown} data-find-pane="">
      <div className="pv-bar small">
        <span className="pv-pages">
          <input
            className="input input-sm pv-page-input"
            aria-label="Page"
            data-action="local"
            ref={pageInput}
            defaultValue={String(page.current)}
            disabled={!doc}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, '')
              e.target.value = v
              setPageDraft(v)
            }}
            onBlur={(e) => {
              setPageDraft(null)
              e.currentTarget.value = String(page.current)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && pageDraft) {
                goPage(Number(pageDraft))
                setPageDraft(null)
                e.currentTarget.blur()
              } else if (e.key === 'Escape') {
                setPageDraft(null)
                e.currentTarget.blur()
              }
            }}
          />
          <span className="muted">/ {total || '–'}</span>
        </span>
        <span className="conv-head-spacer" />
        <button type="button" className="icon-btn" disabled={!doc || zoom <= MIN_ZOOM} onClick={() => zoomBy(1 / 1.2)} aria-label="Zoom out" title={zoom <= MIN_ZOOM ? 'Already at the smallest zoom' : 'Zoom out (or ⌃-scroll, pinch)'}>
          <span aria-hidden className="pv-minus">−</span>
        </button>
        <button type="button" className="btn btn-ghost btn-sm pv-zoom" disabled={!doc || stored === 'fit'} onClick={() => setZoom('fit')} title={stored === 'fit' ? 'Fitting the page width' : 'Fit the page width'}>
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" className="icon-btn" disabled={!doc || zoom >= MAX_ZOOM} onClick={() => zoomBy(1.2)} aria-label="Zoom in" title={zoom >= MAX_ZOOM ? 'Already at the largest zoom' : 'Zoom in (or ⌃-scroll, pinch)'}>
          <Icon name="plus" size={13} />
        </button>
        <button
          type="button"
          className="icon-btn"
          disabled={!doc}
          aria-label="Find in the PDF"
          title="Find in the PDF (⌘F)"
          onClick={() => {
            setFind((f) => (f ? null : { q: '', at: 0 }))
            requestAnimationFrame(() => findInput.current?.focus())
          }}
        >
          <Icon name="search" size={13} />
        </button>
        {on && (
          <button type="button" className={`icon-btn pv-notes-toggle${panel ? ' is-on' : ''}`} aria-pressed={panel} aria-label={`${panel ? 'Hide' : 'Show'} comments`} title={`${panel ? 'Hide' : 'Show'} comments and highlights${open ? ` (${open} open)` : ''}; select text to add one`} onClick={() => setPanel(!panel)}>
            <Icon name="chat" size={13} />
            {open > 0 && <span className="pv-notes-count">{open}</span>}
          </button>
        )}
      </div>
      {find && (
        <div className="pv-find small" role="search">
          <input
            ref={findInput}
            autoFocus
            className="input input-sm pv-find-input"
            placeholder={`Find in ${name}`}
            aria-label={`Find in ${name}`}
            value={find.q}
            data-action="local"
            onChange={(e) => setFind({ q: e.target.value, at: 0 })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                goHit(find.at + (e.shiftKey ? -1 : 1) - (hits.length && find.at === 0 && !e.shiftKey && !find.q ? 1 : 0))
              } else if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                setFind(null)
                scroller.current?.focus()
              }
            }}
          />
          <span className="muted pv-find-count">{!q ? '' : texts === null ? 'Searching…' : hits.length ? `${find.at + 1} of ${hits.length}` : 'No matches'}</span>
          <button type="button" className="icon-btn" disabled={!hits.length} onClick={() => goHit(find.at - 1)} data-action="local" aria-label="Previous match" title="Previous match (⇧Enter)">
            <Icon name="arrowUp" size={13} />
          </button>
          <button type="button" className="icon-btn" disabled={!hits.length} onClick={() => goHit(find.at + 1)} data-action="local" aria-label="Next match" title="Next match (Enter)">
            <Icon name="chevronDown" size={13} />
          </button>
          <button type="button" className="icon-btn" onClick={() => setFind(null)} data-action="local" aria-label="Close find" title="Close (Esc)">
            <Icon name="close" size={13} />
          </button>
        </div>
      )}
      <div className="pv-body">
        <div className="pv-scroll-wrap">
        <OverlayScrollbar target={scroller} />
        <div className="pv-scroll" ref={scroller} tabIndex={0} aria-label={name} onScroll={remember} onClick={onClick} onMouseUp={nt.onMouseUp}>
          {error && !doc && <p className="lf-empty lf-error">Can’t show {name}: {error}</p>}
          {!error && !doc && <p className="lf-empty muted">Reading the PDF…</p>}
          {doc && (
            <div ref={col} className="pv-pages-col" style={{ height: (tops[tops.length - 1] ?? 0) + Math.round((doc.sizes[doc.sizes.length - 1]?.h ?? 0) * zoom) + GAP, width: Math.round(widest * zoom) + 2 * GAP }}>
              {doc.sizes.map((s, i) => (
                <PdfPage key={i} pdf={doc.pdf} n={i + 1} size={s} zoom={zoom} top={tops[i]} root={scroller} query={q} flash={flash?.page === i + 1 ? flash : null} marks={nt.marksByPage.get(i + 1) ?? NO_MARKS} onMark={nt.onMark} onLink={onLink} />
              ))}
            </div>
          )}
        </div>
        </div>
        {on && panel && (
          <aside className="pv-notes-pane" style={{ '--pv-notes-width': nt.panelWidth ? `${nt.panelWidth}px` : undefined } as CSSProperties}>
            <PaneResizer setWidth={nt.setPanelWidth} label="Resize the comments" min={200} keep={240} />
            <PdfCommentsPanel
              list={nt.list}
              error={nt.listError}
              reload={() => void nt.reload()}
              spots={nt.spots}
              active={nt.active}
              draft={nt.draftAt ? null : nt.draft}
              setDraft={nt.setDraft}
              post={nt.post}
              update={nt.update}
              remove={nt.remove}
              reveal={(c) => void nt.revealComment(c)}
              toSource={nt.toSource}
              showResolved={nt.showResolved}
              setShowResolved={nt.setShowResolved}
            />
          </aside>
        )}
      </div>
      {nt.draft && nt.draftAt && (
        <div className="pv-draft-anchor" style={{ left: nt.draftAt.x, top: nt.draftAt.y } as CSSProperties}>
          <DraftCard float draft={nt.draft} setDraft={nt.setDraft} post={nt.post} />
        </div>
      )}
      {pop && (
        <div className="nc-pop pv-sel-pop" role="toolbar" aria-label="Annotate the selection" style={{ left: pop.x, top: pop.y } as CSSProperties} onMouseDown={(e) => e.preventDefault()}>
          <button type="button" className="nc-pop-btn" title="Highlight the selection (H)" onClick={() => void nt.highlight(pop)}>
            <span className="nc-swatch" aria-hidden />
            Highlight
          </button>
          <button type="button" className="nc-pop-btn" title="Comment on the selection (C)" onClick={() => void nt.comment(pop)}>
            <Icon name="chat" size={13} />
            Comment
          </button>
          <button type="button" className="nc-pop-btn" disabled={!canAsk} title={canAsk ? 'Ask an agent to edit the source of this passage (⌘K)' : 'Ask edits a .tex; open the .tex to see this PDF beside its source'} onClick={() => void nt.ask(pop)}>
            <Icon name="sparkle" size={13} />
            Ask <kbd className="pv-kbd">⌘K</kbd>
          </button>
        </div>
      )}
      {toast && (
        <div className="nc-undo pv-toast" role="status">
          <span>{toast.label}</span>
          {toast.undo && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                const u = toast.undo
                setToast(null)
                u?.()
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  )
})
