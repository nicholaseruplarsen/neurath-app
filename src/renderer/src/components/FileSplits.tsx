import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react'
import { FILE_DRAG_TYPE, SHARE_MAX, SHARE_MIN, activeOf, boxes, dropFile, fileIn, focusPane, layoutOf, withShare, zoneAt, type DividerBox, type DropZone, type SplitPlace } from '@/data/file-splits'

const pct = (n: number) => `${n * 100}%`
const hasFile = (e: DragEvent) => e.dataTransfer.types.includes(FILE_DRAG_TYPE)
const ZONE_LABEL: Record<DropZone, string> = { left: 'Open in a split on the left', right: 'Open in a split on the right', top: 'Open in a split above', bottom: 'Open in a split below', center: 'Open here' }

export function FileSplits({
  place,
  setPlace,
  single,
  children
}: {
  place: SplitPlace
  setPlace: (f: (p: SplitPlace) => SplitPlace) => void
  single: boolean
  children: (id: string, file: string | null, active: boolean, split: boolean) => ReactNode
}) {
  const area = useRef<HTMLDivElement>(null)
  const [over, setOver] = useState<{ id: string; zone: DropZone } | null>(null)
  const [carrying, setCarrying] = useState(false)
  useEffect(() => {
    const end = () => {
      setCarrying(false)
      setOver(null)
    }
    document.addEventListener('dragend', end)
    document.addEventListener('drop', end)
    return () => {
      document.removeEventListener('dragend', end)
      document.removeEventListener('drop', end)
    }
  }, [])
  const layout = layoutOf(place)
  const active = activeOf(place)
  const { panes, dividers } = boxes(layout)
  const shown = single ? panes.filter((p) => p.id === active).map((p) => ({ ...p, x: 0, y: 0, w: 1, h: 1 })) : panes
  const split = shown.length > 1

  const onOver = (id: string) => (e: DragEvent<HTMLDivElement>) => {
    if (!hasFile(e)) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
    const zone = zoneAt(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY)
    if (over?.id !== id || over.zone !== zone) setOver({ id, zone })
  }
  const onLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null)
  }
  const onDrop = (id: string) => (e: DragEvent<HTMLDivElement>) => {
    if (!hasFile(e)) return
    e.preventDefault()
    e.stopPropagation()
    const file = e.dataTransfer.getData(FILE_DRAG_TYPE)
    const zone = zoneAt(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY)
    setOver(null)
    if (file) setPlace((p) => dropFile(p, id, zone, file))
  }

  return (
    <div
      className={`lf-splits${split ? ' is-split' : ''}`}
      ref={area}
      onDragEnterCapture={(e) => hasFile(e) && !carrying && setCarrying(true)}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && (setCarrying(false), setOver(null))}
    >
      {shown.map((b) => (
        <div
          key={b.id}
          className={`lf-split-pane${split && b.id === active ? ' is-active' : ''}${b.x > 0 ? ' has-left' : ''}${b.y > 0 ? ' has-top' : ''}`}
          style={{ left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h) }}
          data-pane={b.id}
          onPointerDownCapture={() => b.id !== active && setPlace((p) => focusPane(p, b.id))}
          onFocusCapture={() => b.id !== active && setPlace((p) => focusPane(p, b.id))}
          onDragOverCapture={onOver(b.id)}
          onDragEnterCapture={onOver(b.id)}
          onDragLeave={onLeave}
          onDropCapture={onDrop(b.id)}
        >
          {children(b.id, fileIn(place, b.id), b.id === active, split)}
          {carrying && <div className="lf-drop-catch" />}
          {over?.id === b.id && (
            <div className={`lf-drop is-${over.zone}`} aria-hidden>
              <span className="lf-drop-label small">{ZONE_LABEL[over.zone]}</span>
            </div>
          )}
        </div>
      ))}
      {!single && dividers.map((d) => <Divider key={d.id} d={d} area={area} onShare={(s) => setPlace((p) => ({ ...p, layout: withShare(layoutOf(p), d.id, s) }))} />)}
    </div>
  )
}

function Divider({ d, area, onShare }: { d: DividerBox; area: React.RefObject<HTMLDivElement | null>; onShare: (s: number) => void }) {
  const [dragging, setDragging] = useState(false)
  const row = d.dir === 'row'
  const style: CSSProperties = row ? { left: pct(d.x + d.w * d.share), top: pct(d.y), height: pct(d.h) } : { top: pct(d.y + d.h * d.share), left: pct(d.x), width: pct(d.w) }
  return (
    <div
      className={`lf-split-divider ${row ? 'is-row' : 'is-col'}${dragging ? ' is-dragging' : ''}`}
      style={style}
      role="separator"
      aria-orientation={row ? 'vertical' : 'horizontal'}
      aria-label="Resize the split"
      aria-valuenow={Math.round(d.share * 100)}
      aria-valuemin={SHARE_MIN * 100}
      aria-valuemax={SHARE_MAX * 100}
      title="Drag to resize · double-click to make both halves equal"
      tabIndex={0}
      onPointerDown={(e) => {
        const r = area.current?.getBoundingClientRect()
        if (e.button !== 0 || !r) return
        e.preventDefault()
        const t = e.currentTarget
        t.setPointerCapture(e.pointerId)
        setDragging(true)
        document.body.classList.add('is-resizing')
        if (!row) document.body.classList.add('is-resizing-rows')
        const move = (m: PointerEvent) => onShare(row ? ((m.clientX - r.left) / r.width - d.x) / d.w : ((m.clientY - r.top) / r.height - d.y) / d.h)
        const up = () => {
          t.removeEventListener('pointermove', move)
          t.removeEventListener('pointerup', up)
          t.removeEventListener('pointercancel', up)
          document.body.classList.remove('is-resizing', 'is-resizing-rows')
          setDragging(false)
        }
        t.addEventListener('pointermove', move)
        t.addEventListener('pointerup', up)
        t.addEventListener('pointercancel', up)
      }}
      onDoubleClick={() => onShare(0.5)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 0.1 : 0.03
        if (e.key === (row ? 'ArrowLeft' : 'ArrowUp')) onShare(d.share - step)
        else if (e.key === (row ? 'ArrowRight' : 'ArrowDown')) onShare(d.share + step)
        else return
        e.preventDefault()
      }}
    />
  )
}
