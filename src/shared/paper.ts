export type PaperKind = 'board' | 'rect' | 'text' | 'image'

export interface PaperLayer {
  id: string
  kind: PaperKind
  name: string
  x: number
  y: number
  w: number
  h: number
  fill: string
  radius?: number
  size?: number
  text?: string
  weight?: number
  align?: 'left' | 'center' | 'right'
  font?: 'sans' | 'mono'
  src?: string
  stroke?: string
  strokeWidth?: number
  opacity?: number
  parent?: string
}

export type PaperOp =
  | { type: 'create'; item: Partial<PaperLayer> & { kind: PaperKind } }
  | { type: 'update'; id: string; changes: Partial<PaperLayer> }
  | { type: 'delete'; id: string }
  | { type: 'order'; ids: string[] }
  | { type: 'replace'; items: Partial<PaperLayer>[] }

export interface PaperEdit {
  rev: number
  at: string
  actor: string
  summary: string
}

export interface PaperDoc {
  rev: number
  items: PaperLayer[]
  updatedAt: string | null
  by: string | null
  log: PaperEdit[]
}

export const PAPER_MAX_LAYERS = 2000
const LOG_MAX = 40
const HEX = /^#[0-9a-f]{6}$/i
const ICON = /^icon:BTN[A-Za-z0-9_-]+$/
const DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/
const KINDS: PaperKind[] = ['board', 'rect', 'text', 'image']
const NAMES: Record<PaperKind, string> = { board: 'Artboard', rect: 'Rectangle', text: 'Text', image: 'Image' }

export const emptyPaper = (): PaperDoc => ({ rev: 0, items: [], updatedAt: null, by: null, log: [] })

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function fail(item: { id?: unknown; name?: unknown }, why: string): never {
  throw new Error(`Layer ${String(item.name || item.id || '?')}: ${why}`)
}

export function checkLayer(raw: unknown): PaperLayer {
  const item = (raw ?? {}) as Record<string, unknown>
  const kind = item.kind as PaperKind
  if (!KINDS.includes(kind)) fail(item, `kind is one of ${KINDS.join(', ')}`)
  if (typeof item.id !== 'string' || !item.id || item.id.length > 100) fail(item, 'id is a string of 1–100 characters')
  const name = item.name === undefined ? NAMES[kind] : item.name
  if (typeof name !== 'string' || name.length > 120) fail(item, 'name is a string of at most 120 characters')
  const fill = item.fill ?? (kind === 'text' ? '#0b0b0b' : kind === 'board' ? '#ffffff' : '#d9d9d9')
  if (typeof fill !== 'string' || !HEX.test(fill)) fail(item, 'fill is #rrggbb')
  const { x, y, w, h } = item
  if (![x, y, w, h].every(finite)) fail(item, 'x, y, w and h are numbers')
  if (Math.max(Math.abs(x as number), Math.abs(y as number)) > 1e6) fail(item, 'x and y are within ±1,000,000')
  if ((w as number) < 1 || (h as number) < 1 || (w as number) > 10000 || (h as number) > 10000) fail(item, 'w and h are 1–10,000')
  const out: PaperLayer = { id: item.id as string, kind, name, x: x as number, y: y as number, w: w as number, h: h as number, fill }
  if (item.opacity !== undefined) {
    if (!finite(item.opacity) || item.opacity < 0 || item.opacity > 1) fail(item, 'opacity is 0–1')
    if (item.opacity < 1) out.opacity = item.opacity
  }
  if (item.parent !== undefined && item.parent !== null && item.parent !== '') {
    if (typeof item.parent !== 'string' || item.parent.length > 100) fail(item, 'parent is a layer id')
    out.parent = item.parent
  }
  if (kind === 'text') {
    const size = item.size ?? 24
    if (!finite(size) || size < 6 || size > 400) fail(item, 'size is 6–400')
    const text = item.text ?? name
    if (typeof text !== 'string' || text.length > 4000) fail(item, 'text is at most 4,000 characters')
    out.size = size
    out.text = text
    if (item.weight !== undefined) {
      if (![300, 400, 500, 600, 700, 800].includes(item.weight as number)) fail(item, 'weight is 300, 400, 500, 600, 700 or 800')
      if (item.weight !== 400) out.weight = item.weight as number
    }
    if (item.align !== undefined) {
      if (!['left', 'center', 'right'].includes(item.align as string)) fail(item, 'align is left, center or right')
      if (item.align !== 'left') out.align = item.align as PaperLayer['align']
    }
    if (item.font !== undefined) {
      if (!['sans', 'mono'].includes(item.font as string)) fail(item, 'font is sans or mono')
      if (item.font === 'mono') out.font = 'mono'
    }
    return out
  }
  const radius = item.radius ?? 0
  if (!finite(radius) || radius < 0 || radius > 5000) fail(item, 'radius is 0–5,000')
  out.radius = radius
  if (item.stroke !== undefined && item.stroke !== null && item.stroke !== '') {
    if (typeof item.stroke !== 'string' || !HEX.test(item.stroke)) fail(item, 'stroke is #rrggbb')
    const width = item.strokeWidth ?? 1
    if (!finite(width) || width <= 0 || width > 50) fail(item, 'strokeWidth is above 0, at most 50')
    out.stroke = item.stroke
    out.strokeWidth = width
  }
  if (kind === 'image') {
    const src = item.src
    if (typeof src !== 'string' || !(ICON.test(src) || (src.length <= 400_000 && DATA_IMAGE.test(src))))
      fail(item, 'src is "icon:BTN<Name>" (a Warcraft III icon from avatars.view) or a base64 data:image URL under 400 KB')
    out.src = src
  }
  return out
}

export function checkLayers(raw: unknown[]): PaperLayer[] {
  if (raw.length > PAPER_MAX_LAYERS) throw new Error(`At most ${PAPER_MAX_LAYERS} layers`)
  const ids = new Set<string>()
  const items = raw.map((r) => {
    const l = checkLayer(r)
    if (ids.has(l.id)) throw new Error(`Two layers have the id ${l.id}`)
    ids.add(l.id)
    return l
  })
  return items.map((l) => (l.parent && !ids.has(l.parent) ? { ...l, parent: undefined } : l)).map(dropUndefined)
}

function dropUndefined(l: PaperLayer): PaperLayer {
  const out = { ...l } as Record<string, unknown>
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k]
  return out as unknown as PaperLayer
}

export interface ApplyResult {
  doc: PaperDoc
  skipped: string[]
}

export function applyPaperOps(doc: PaperDoc, ops: PaperOp[], o: { actor: string; at: string; strict: boolean; newId: () => string }): ApplyResult {
  if (!Array.isArray(ops) || !ops.length) throw new Error('operations is a non-empty list')
  let next: Record<string, unknown>[] = doc.items.map((l) => ({ ...l }))
  const skipped: string[] = []
  const miss = (id: string, op: string) => {
    if (o.strict) throw new Error(`No layer ${id} (${op}); read paper.document for the current ids`)
    skipped.push(`${op} ${id}`)
  }
  let created = 0, updated = 0, deleted = 0, replaced = false
  for (const op of ops) {
    if (op?.type === 'create') {
      if (!op.item || typeof op.item !== 'object') throw new Error('create needs item')
      const id = typeof op.item.id === 'string' && op.item.id ? op.item.id : o.newId()
      if (next.some((l) => l.id === id)) {
        if (o.strict) throw new Error(`Layer ${id} already exists; update it instead`)
        skipped.push(`create ${id}`)
        continue
      }
      next.push({ ...op.item, id })
      created++
    } else if (op?.type === 'update') {
      const at = next.findIndex((l) => l.id === op.id)
      if (!op.changes || typeof op.changes !== 'object' || 'id' in op.changes || 'kind' in op.changes) throw new Error('update needs changes (not id or kind)')
      if (at < 0) { miss(op.id, 'update'); continue }
      const merged = { ...next[at], ...op.changes } as Record<string, unknown>
      for (const [k, v] of Object.entries(op.changes)) if (v === null) delete merged[k]
      next[at] = merged
      updated++
    } else if (op?.type === 'delete') {
      const at = next.findIndex((l) => l.id === op.id)
      if (at < 0) { miss(op.id, 'delete'); continue }
      const gone = new Set([op.id])
      for (let grew = true; grew; ) {
        grew = false
        for (const l of next) if (typeof l.parent === 'string' && gone.has(l.parent) && !gone.has(l.id as string)) { gone.add(l.id as string); grew = true }
      }
      next = next.filter((l) => !gone.has(l.id as string))
      deleted += gone.size
    } else if (op?.type === 'order') {
      if (!Array.isArray(op.ids)) throw new Error('order needs ids, the layers bottom to top')
      const rank = new Map(op.ids.map((id, i) => [id, i]))
      const listed = next.filter((l) => rank.has(l.id as string)).sort((a, b) => rank.get(a.id as string)! - rank.get(b.id as string)!)
      let i = 0
      next = next.map((l) => (rank.has(l.id as string) ? listed[i++] : l))
    } else if (op?.type === 'replace') {
      if (!Array.isArray(op.items)) throw new Error('replace needs items')
      next = op.items.map((l) => ({ ...l, id: typeof l?.id === 'string' && l.id ? l.id : o.newId() }))
      replaced = true
    } else throw new Error('each operation is {type:"create",item} | {type:"update",id,changes} | {type:"delete",id} | {type:"order",ids} | {type:"replace",items}')
  }
  const items = checkLayers(next)
  const parts = replaced ? [`replaced the design (${items.length} layers)`] : [created && `added ${created}`, updated && `changed ${updated}`, deleted && `removed ${deleted}`].filter(Boolean) as string[]
  if (!parts.length && !replaced && JSON.stringify(items) === JSON.stringify(doc.items)) return { doc, skipped }
  const rev = doc.rev + 1
  const summary = parts.join(', ') || 'reordered layers'
  return {
    doc: { rev, items, updatedAt: o.at, by: o.actor, log: [{ rev, at: o.at, actor: o.actor, summary }, ...doc.log].slice(0, LOG_MAX) },
    skipped
  }
}

export function diffPaper(before: PaperLayer[], after: PaperLayer[]): PaperOp[] {
  const was = new Map(before.map((l) => [l.id, l]))
  const now = new Map(after.map((l) => [l.id, l]))
  const ops: PaperOp[] = []
  for (const l of before) if (!now.has(l.id)) ops.push({ type: 'delete', id: l.id })
  for (const l of after) {
    const old = was.get(l.id)
    if (!old) { ops.push({ type: 'create', item: l }); continue }
    if (old.kind !== l.kind) { ops.push({ type: 'delete', id: l.id }, { type: 'create', item: l }); continue }
    const changes: Record<string, unknown> = {}
    for (const k of new Set([...Object.keys(old), ...Object.keys(l)]) as Set<keyof PaperLayer>)
      if (k !== 'id' && k !== 'kind' && JSON.stringify(old[k]) !== JSON.stringify(l[k])) changes[k] = l[k] === undefined ? null : l[k]
    if (Object.keys(changes).length) ops.push({ type: 'update', id: l.id, changes })
  }
  const common = after.filter((l) => was.has(l.id)).map((l) => l.id)
  const oldOrder = before.filter((l) => now.has(l.id)).map((l) => l.id)
  if (common.join('\n') !== oldOrder.join('\n')) ops.push({ type: 'order', ids: after.map((l) => l.id) })
  return ops
}
