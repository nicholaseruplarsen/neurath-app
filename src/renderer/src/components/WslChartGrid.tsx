import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { usePersistentState } from '@/data/persist'

const MAX_ROWS = 4
const ROW_PX = 150

export interface GridItem {
  id: string
  title: string
  node: ReactNode
  size?: string
}

type Size = { w: number; h: number }
type Drag = { kind: 'move'; id: string; grabX: number; grabY: number; pointer: number; x0: number; y0: number; live: boolean; from: string[] } | { kind: 'size'; id: string; x0: number; y0: number; w0: number; h0: number; pointer: number }

const parseSize = (s: string | undefined, fallback = '1x1'): Size => {
  const m = /^(\d)x(\d)$/.exec(s ?? fallback)
  return m ? { w: Number(m[1]), h: Number(m[2]) } : { w: 1, h: 1 }
}

type Place = { c: number; r: number; w: number; h: number }

function pack(boxes: { id: string; w: number; h: number }[], cols: number): Map<string, Place> {
  const taken: boolean[][] = []
  const free = (r: number, c: number) => !taken[r]?.[c]
  const take = (r: number, c: number) => ((taken[r] ??= [])[c] = true)
  const out = new Map<string, Place>()
  for (const b of boxes) {
    const w = Math.min(b.w, cols)
    for (let r = 0, done = false; !done; r++)
      for (let c = 0; c + w <= cols && !done; c++) {
        let fits = true
        for (let y = r; y < r + b.h && fits; y++) for (let x = c; x < c + w && fits; x++) fits = free(y, x)
        if (!fits) continue
        for (let y = r; y < r + b.h; y++) for (let x = c; x < c + w; x++) take(y, x)
        out.set(b.id, { c, r, w, h: b.h })
        done = true
      }
  }
  for (const b of boxes) {
    const p = out.get(b.id)!
    const column = (x: number) => Array.from({ length: p.h }, (_, i) => p.r + i).every((y) => free(y, x))
    while (p.c + p.w < cols && column(p.c + p.w)) {
      for (let y = p.r; y < p.r + p.h; y++) take(y, p.c + p.w)
      p.w++
    }
  }
  return out
}

function ordered(items: GridItem[], order: string[]): GridItem[] {
  const rank = (id: string) => {
    const i = order.indexOf(id)
    return i < 0 ? order.length + items.findIndex((x) => x.id === id) : i
  }
  return [...items].sort((a, b) => rank(a.id) - rank(b.id))
}

export function WslChartGrid({ items, keys: store, className, plotH = 40 }: { items: GridItem[]; keys: { order: string; sizes: string }; className?: string; plotH?: number }) {
  const [savedOrder, setOrder] = usePersistentState<string[]>(store.order, [])
  const [savedSizes, setSizes] = usePersistentState<Record<string, string>>(store.sizes, {})
  const [preview, setPreview] = useState<{ order: string[]; sizes: Record<string, string> } | null>(null)
  const drag = useRef<Drag | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  const cells = useRef(new Map<string, HTMLDivElement>())
  const rects = useRef(new Map<string, { x: number; y: number }>())
  const [dragging, setDragging] = useState<string | null>(null)
  const [cols, setCols] = useState(3)
  useLayoutEffect(() => {
    const g = grid.current
    if (!g) return
    const read = () => setCols(getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length || 1)
    read()
    const ro = new ResizeObserver(read)
    ro.observe(g)
    return () => ro.disconnect()
  }, [])
  const sizeOf = (id: string, from: Record<string, string>) => parseSize(from[id], items.find((x) => x.id === id)?.size)
  const isDefault = (id: string, v: string) => v === (items.find((x) => x.id === id)?.size ?? '1x1')

  const order = preview?.order ?? savedOrder
  const sizes = preview?.sizes ?? savedSizes
  const list = ordered(items, order)
  const ids = list.map((x) => x.id)
  const placed = pack(list.map((x) => ({ id: x.id, ...sizeOf(x.id, sizes) })), cols)
  const customised = savedOrder.length > 0 || Object.keys(savedSizes).length > 0

  useLayoutEffect(() => {
    for (const [id, el] of cells.current) {
      const now = { x: el.offsetLeft, y: el.offsetTop }
      const was = rects.current.get(id)
      rects.current.set(id, now)
      if (!was || id === dragging || (was.x === now.x && was.y === now.y)) continue
      el.style.transition = 'none'
      el.style.transform = `translate(${was.x - now.x}px, ${was.y - now.y}px)`
      void el.offsetWidth
      el.style.transition = ''
      el.style.transform = ''
    }
  })

  const columns = () => {
    const g = grid.current
    if (!g) return { cols: 1, colW: 200, gap: 16 }
    const cs = getComputedStyle(g)
    const cols = cs.gridTemplateColumns.split(' ').filter(Boolean).length || 1
    const gap = parseFloat(cs.columnGap) || 0
    return { cols, colW: (g.clientWidth - gap * (cols - 1)) / cols, gap }
  }

  const start = (e: PointerEvent<HTMLDivElement>, id: string) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    const el = cells.current.get(id)
    if (!el || target.closest('button, a, input, select, textarea, [role="menu"]')) return
    if (target.closest('.wc-grip')) {
      const s = sizeOf(id, sizes)
      drag.current = { kind: 'size', id, x0: e.clientX, y0: e.clientY, w0: el.offsetWidth, h0: s.h, pointer: e.pointerId }
    } else {
      const g = grid.current!.getBoundingClientRect()
      drag.current = { kind: 'move', id, grabX: e.clientX - g.left - el.offsetLeft, grabY: e.clientY - g.top - el.offsetTop, pointer: e.pointerId, x0: e.clientX, y0: e.clientY, live: false, from: ids }
      return
    }
    e.preventDefault()
    el.setPointerCapture(e.pointerId)
    setPreview({ order: ids, sizes: { ...sizes } })
  }

  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.pointer !== e.pointerId) return
    const el = cells.current.get(d.id)!
    if (d.kind === 'move' && !d.live) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 4) return
      d.live = true
      window.getSelection()?.removeAllRanges()
      el.setPointerCapture(e.pointerId)
      setDragging(d.id)
      setPreview({ order: ids, sizes: { ...sizes } })
      return
    }
    if (!preview) return
    if (d.kind === 'size') {
      const { cols, colW, gap } = columns()
      const w = Math.max(1, Math.min(cols, Math.round((d.w0 + e.clientX - d.x0 + gap) / (colW + gap))))
      const h = Math.max(1, Math.min(MAX_ROWS, d.h0 + Math.round((e.clientY - d.y0) / ROW_PX)))
      const next = `${w}x${h}`
      if (preview.sizes[d.id] !== next) setPreview({ ...preview, sizes: { ...preview.sizes, [d.id]: next } })
      return
    }
    const g = grid.current!.getBoundingClientRect()
    const px = e.clientX - g.left
    const py = e.clientY - g.top
    el.style.transition = 'none'
    el.style.transform = `translate(${px - d.grabX - el.offsetLeft}px, ${py - d.grabY - el.offsetTop}px)`
    const others = [...cells.current].filter(([id]) => id !== d.id)
    const bottom = Math.max(0, ...others.map(([, o]) => o.offsetTop + o.offsetHeight))
    let next: string[] | null = null
    if (py > bottom) next = [...d.from.filter((x) => x !== d.id), d.id]
    else {
      const hit = others.find(([, o]) => px >= o.offsetLeft && px <= o.offsetLeft + o.offsetWidth && py >= o.offsetTop && py <= o.offsetTop + o.offsetHeight)
      if (hit) {
        next = d.from.slice()
        const a = next.indexOf(d.id)
        const b = next.indexOf(hit[0])
        if (a >= 0 && b >= 0) [next[a], next[b]] = [next[b], next[a]]
      } else return
    }
    if (next && next.join() !== preview.order.join()) setPreview({ ...preview, order: next })
  }

  const finish = (commit: boolean) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    if (d.kind === 'move' && !d.live) return
    const el = cells.current.get(d.id)
    if (el) {
      el.style.transition = ''
      el.style.transform = ''
    }
    if (commit && preview) {
      if (d.kind === 'move' && preview.order.join() !== ordered(items, savedOrder).map((x) => x.id).join()) setOrder(preview.order)
      if (d.kind === 'size') setSizes(Object.fromEntries(Object.entries(preview.sizes).filter(([k, v]) => !isDefault(k, v))))
    }
    setDragging(null)
    setPreview(null)
  }

  const keys = (id: string) => (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && drag.current) {
      e.preventDefault()
      finish(false)
      return
    }
    if (!e.altKey) return
    const i = ids.indexOf(id)
    const s = sizeOf(id, sizes)
    if (e.shiftKey) {
      const next = e.key === 'ArrowRight' ? { ...s, w: Math.min(cols, s.w + 1) } : e.key === 'ArrowLeft' ? { ...s, w: Math.max(1, s.w - 1) } : e.key === 'ArrowDown' ? { ...s, h: Math.min(MAX_ROWS, s.h + 1) } : e.key === 'ArrowUp' ? { ...s, h: Math.max(1, s.h - 1) } : null
      if (!next) return
      e.preventDefault()
      const rest = Object.fromEntries(Object.entries(savedSizes).filter(([k]) => k !== id))
      setSizes(isDefault(id, `${next.w}x${next.h}`) ? rest : { ...rest, [id]: `${next.w}x${next.h}` })
      return
    }
    const to = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? i + 1 : -2
    if (to < 0 || to >= ids.length) return
    e.preventDefault()
    const next = ids.filter((x) => x !== id)
    next.splice(to, 0, id)
    setOrder(next)
  }

  return (
    <>
      <div className={`wc-grid${className ? ` ${className}` : ''}${dragging ? ' is-dragging' : ''}`} ref={grid}>
        {items.map(({ id, title, node }) => {
          const s = sizeOf(id, sizes)
          const at = placed.get(id) ?? { c: 0, r: 0, w: 1, h: 1 }
          return (
            <div
              key={id}
              ref={(el) => {
                if (el) cells.current.set(id, el)
                else cells.current.delete(id)
              }}
              className={`wc-cell${dragging === id ? ' is-lifted' : ''}`}
              style={{ order: ids.indexOf(id), gridColumn: `${at.c + 1} / span ${at.w}`, gridRow: `${at.r + 1} / span ${at.h}`, ['--wc-plot-h' as string]: `${plotH + (s.h - 1) * ROW_PX}px` }}
              tabIndex={0}
              aria-label={`${title}: drag the box to move it, its corner to resize; Alt+arrows move it, Alt+Shift+arrows resize it`}
              onPointerDown={(e) => start(e, id)}
              onPointerMove={move}
              onPointerUp={() => finish(true)}
              onPointerCancel={() => finish(false)}
              onLostPointerCapture={() => drag.current && finish(true)}
              onKeyDown={keys(id)}
            >
              {node}
              <span className="wc-grip" aria-hidden title="Drag to resize; it snaps to the grid" />
            </div>
          )
        })}
      </div>
      {customised && (
        <button
          type="button"
          className="wc-reset small"
          data-action="local"
          onClick={() => {
            setOrder([])
            setSizes({})
          }}
          title="Put the boxes back in their first order and size"
        >
          Reset layout
        </button>
      )}
    </>
  )
}
