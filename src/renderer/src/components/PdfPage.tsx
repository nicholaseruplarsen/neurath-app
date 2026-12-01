import { memo, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject } from 'react'
import { TextLayer, type PDFDocumentProxy } from 'pdfjs-dist'
import { trackTextLayer } from '@/data/pdf-selection'
import { boxesOf, layerText, type Box } from '@/data/pdf-anchor'
import { NEAR, SEEN, needsRender, pageBox, yieldEach, type Rendered } from '@/data/pdf-render'
import { pageRenders } from '@/data/frame-split'
import { whenIdleWithoutInput } from '@/data/pdf-yield'
import type { MarkSpec } from '@/data/pdf-notes'
import { pageLinks, type PageLink } from '@/data/pdf-links'
import { findAnchor } from '../../../shared/kb-comments'

export interface PageSize {
  w: number
  h: number
}

type Painted = { id: string; cls: string; boxes: Box[] }
const NONE: Painted[] = []

function markHits(layer: HTMLElement, query: string): void {
  for (const s of layer.querySelectorAll<HTMLElement>('span')) s.classList.toggle('pv-hit', Boolean(query) && (s.textContent ?? '').toLowerCase().includes(query))
}

export const PdfPage = memo(function PdfPage({ pdf, n, size, zoom, top, root, query, flash, marks, onMark, onLink }: { pdf: PDFDocumentProxy; n: number; size: PageSize; zoom: number; top: number; root: RefObject<HTMLDivElement | null>; query: string; flash: { x: number; y: number; w: number; h: number; n: number } | null; marks: MarkSpec[]; onMark: (id: string) => void; onLink: (l: PageLink) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const linkRef = useRef(onLink)
  linkRef.current = onLink
  const canvasHost = useRef<HTMLDivElement>(null)
  const textHost = useRef<HTMLDivElement>(null)
  const done = useRef<Rendered | null>(null)
  const near = useRef(false)
  const seen = useRef(false)
  const layer = useRef<HTMLElement | null>(null)
  const [layerN, setLayerN] = useState(0)
  const [painted, setPainted] = useState<Painted[]>(NONE)
  const marksRef = useRef(marks)
  marksRef.current = marks
  const queryRef = useRef(query)
  queryRef.current = query
  const props = useRef({ pdf, n, zoom })
  props.current = { pdf, n, zoom }
  const drawing = useRef<(() => void) | null>(null)
  const texting = useRef<(() => void) | null>(null)
  const w = Math.round(size.w * zoom)
  const h = Math.round(size.h * zoom)

  const draw = useRef(() => {})
  draw.current = () => {
    const { pdf, n, zoom } = props.current
    const dpr = window.devicePixelRatio || 1
    if (!near.current) {
      drawing.current?.()
      drawing.current = null
      return
    }
    if (!needsRender(done.current, true, { src: pdf, zoom, dpr })) return
    drawing.current?.()
    let alive = true
    let cancel: (() => void) | null = null
    drawing.current = () => {
      alive = false
      cancel?.()
    }
    void pdf.getPage(n).then(async (p) => {
      if (!alive) return
      const vp = p.getViewport({ scale: zoom * dpr })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(vp.width)
      canvas.height = Math.ceil(vp.height)
      canvas.style.width = '100%'
      canvas.style.height = '100%'
      const task = p.render({ canvas, viewport: vp })
      task.onContinue = yieldEach(whenIdleWithoutInput)
      cancel = () => task.cancel()
      pageRenders.start()
      try {
        await task.promise
      } catch {
        return
      } finally {
        pageRenders.end()
      }
      if (!alive || !canvasHost.current) return
      canvasHost.current.replaceChildren(canvas)
      done.current = { src: pdf, zoom, dpr }
    })
  }

  const text = useRef(() => {})
  text.current = () => {
    texting.current?.()
    texting.current = null
    if (!seen.current) return
    const { pdf, n, zoom } = props.current
    let alive = true
    let tlayer: TextLayer | null = null
    let untrack: (() => void) | null = null
    texting.current = () => {
      alive = false
      untrack?.()
      tlayer?.cancel()
      textHost.current?.replaceChildren()
      if (layer.current) {
        layer.current = null
        if (marksRef.current.length) setLayerN((k) => k + 1)
      }
    }
    void pdf.getPage(n).then(async (p) => {
      if (!alive) return
      const tl = textHost.current
      if (!tl || !alive) return
      const layerEl = document.createElement('div')
      layerEl.className = 'textLayer'
      tlayer = new TextLayer({ textContentSource: p.streamTextContent(), container: layerEl, viewport: p.getViewport({ scale: zoom }) })
      await tlayer.render().catch(() => undefined)
      if (!alive) return
      const anchors: HTMLAnchorElement[] = []
      for (const l of await pageLinks(p)) {
        const a = document.createElement('a')
        a.className = 'pv-link'
        a.href = l.url ?? '#'
        a.title = l.url ?? 'Go to the reference'
        Object.assign(a.style, { left: `${l.rect[0] * zoom}px`, top: `${l.rect[1] * zoom}px`, width: `${l.rect[2] * zoom}px`, height: `${l.rect[3] * zoom}px` })
        a.addEventListener('click', (e) => {
          e.preventDefault()
          linkRef.current(l)
        })
        anchors.push(a)
      }
      if (!alive) return
      untrack = trackTextLayer(layerEl)
      tl.replaceChildren(layerEl, ...anchors)
      layer.current = layerEl
      markHits(layerEl, queryRef.current)
      if (marksRef.current.length) setLayerN((k) => k + 1)
    })
  }

  useEffect(() => {
    const el = box.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => {
      if (near.current === e.isIntersecting) return
      near.current = e.isIntersecting
      draw.current()
    }, { root: root.current, rootMargin: NEAR })
    const vis = new IntersectionObserver(([e]) => {
      if (seen.current === e.isIntersecting) return
      seen.current = e.isIntersecting
      text.current()
    }, { root: root.current, rootMargin: SEEN })
    io.observe(el)
    vis.observe(el)
    return () => {
      io.disconnect()
      vis.disconnect()
    }
  }, [root])

  useEffect(() => {
    draw.current()
  }, [pdf, n, zoom, w, h])
  useEffect(() => () => drawing.current?.(), [])

  useEffect(() => {
    text.current()
  }, [pdf, n, zoom])
  useEffect(() => () => texting.current?.(), [])

  useEffect(() => {
    if (layer.current) markHits(layer.current, query)
  }, [query])

  const markKey = JSON.stringify(marks.map((m) => [m.id, m.kind, m.resolved, m.replied, m.active, m.anchor.quote, m.anchor.prefix]))
  useLayoutEffect(() => {
    const b = box.current
    const l = layer.current
    if (!l || !b || !l.isConnected || !marks.length) return setPainted(NONE)
    const map = layerText(l)
    const origin = b.getBoundingClientRect()
    setPainted(
      marks.flatMap((m) => {
        const hit = findAnchor(map.text, m.anchor)
        if (!hit) return []
        const cls = `pv-mark is-${m.kind}${m.resolved ? ' is-resolved' : ''}${m.replied ? ' is-replied' : ''}${m.active ? ' is-active' : ''}`
        return [{ id: m.id, cls, boxes: boxesOf(map, hit, origin, zoom) }]
      })
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layerN, markKey, zoom])

  const onPageClick = (e: ReactMouseEvent) => {
    if (e.metaKey || e.ctrlKey || !painted.length) return
    const s = document.getSelection()
    if (s && !s.isCollapsed) return
    const b = box.current?.getBoundingClientRect()
    if (!b) return
    const x = (e.clientX - b.left) / zoom
    const y = (e.clientY - b.top) / zoom
    const hit = painted.find((p) => p.boxes.some((q) => x >= q.x && x <= q.x + q.w && y >= q.y - 1 && y <= q.y + q.h + 1))
    if (hit) onMark(hit.id)
  }

  return (
    <div ref={box} className="pv-page" data-page={n} style={{ top, ...pageBox(w, h), ['--total-scale-factor' as string]: zoom }} onClick={onPageClick}>
      <div ref={canvasHost} className="pv-canvas" />
      {painted.length > 0 && (
        <div className="pv-marks" aria-hidden>
          {painted.flatMap((p) => p.boxes.map((q, i) => <div key={`${p.id}:${i}`} className={p.cls} style={{ left: q.x * zoom, top: q.y * zoom, width: q.w * zoom, height: q.h * zoom }} />))}
        </div>
      )}
      <div ref={textHost} className="pv-text" />
      {flash && <div key={flash.n} className="pv-flash" style={{ left: flash.x * zoom - 4, top: (flash.y - (flash.h || 12)) * zoom - 2, width: Math.max(flash.w * zoom, 48) + 8, height: Math.max((flash.h || 12) * zoom, 14) + 6 }} />}
    </div>
  )
})
