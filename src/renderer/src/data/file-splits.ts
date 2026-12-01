export type SplitLayout = { pane: string } | { dir: 'row' | 'col'; share: number; a: SplitLayout; b: SplitLayout }
export type DropZone = 'left' | 'right' | 'top' | 'bottom' | 'center'

export interface SplitPlace {
  root: string | null
  expanded: string[]
  open: string | null
  machine?: 'devbox'
  layout?: SplitLayout
  panes?: Record<string, string | null>
  active?: string
  tabs?: Record<string, string[]>
}

export const MAIN_PANE = 'main'
export const SHARE_MIN = 0.15
export const SHARE_MAX = 0.85
export const FILE_DRAG_TYPE = 'application/x-neurath-file'

export const activeOf = (p: SplitPlace): string => p.active ?? MAIN_PANE
export const layoutOf = (p: SplitPlace): SplitLayout => p.layout ?? { pane: activeOf(p) }
export const fileIn = (p: SplitPlace, id: string): string | null => (id === activeOf(p) ? p.open : p.panes?.[id] ?? null)

export function leaves(l: SplitLayout): string[] {
  return 'pane' in l ? [l.pane] : [...leaves(l.a), ...leaves(l.b)]
}

export interface PaneBox {
  id: string
  x: number
  y: number
  w: number
  h: number
}
export interface DividerBox extends PaneBox {
  dir: 'row' | 'col'
  share: number
}

export function boxes(l: SplitLayout, b = { x: 0, y: 0, w: 1, h: 1 }, path = ''): { panes: PaneBox[]; dividers: DividerBox[] } {
  if ('pane' in l) return { panes: [{ id: l.pane, ...b }], dividers: [] }
  const s = l.share
  const [ba, bb] =
    l.dir === 'row'
      ? [{ ...b, w: b.w * s }, { ...b, x: b.x + b.w * s, w: b.w * (1 - s) }]
      : [{ ...b, h: b.h * s }, { ...b, y: b.y + b.h * s, h: b.h * (1 - s) }]
  const A = boxes(l.a, ba, `${path}a`)
  const B = boxes(l.b, bb, `${path}b`)
  return { panes: [...A.panes, ...B.panes], dividers: [{ id: path || 'root', dir: l.dir, share: s, ...b }, ...A.dividers, ...B.dividers] }
}

export function splitAt(l: SplitLayout, target: string, zone: Exclude<DropZone, 'center'>, id: string): SplitLayout {
  if ('pane' in l) {
    if (l.pane !== target) return l
    const fresh = { pane: id }
    const dir = zone === 'left' || zone === 'right' ? 'row' : 'col'
    const first = zone === 'left' || zone === 'top'
    return { dir, share: 0.5, a: first ? fresh : l, b: first ? l : fresh }
  }
  return { ...l, a: splitAt(l.a, target, zone, id), b: splitAt(l.b, target, zone, id) }
}

export function without(l: SplitLayout, id: string): SplitLayout | null {
  if ('pane' in l) return l.pane === id ? null : l
  const a = without(l.a, id)
  const b = without(l.b, id)
  if (!a) return b
  if (!b) return a
  return { ...l, a, b }
}

export function withShare(l: SplitLayout, path: string, share: number): SplitLayout {
  if ('pane' in l) return l
  const s = Math.max(SHARE_MIN, Math.min(SHARE_MAX, share))
  if (path === 'root' || path === '') return { ...l, share: s }
  const [head, rest] = [path[0], path.slice(1)]
  return head === 'a' ? { ...l, a: withShare(l.a, rest || 'root', s) } : { ...l, b: withShare(l.b, rest || 'root', s) }
}

function tidy(p: SplitPlace, layout: SplitLayout, active: string, open: string | null, panes: Record<string, string | null>): SplitPlace {
  const ids = leaves(layout)
  const kept = Object.fromEntries(Object.entries(panes).filter(([k]) => k !== active && ids.includes(k)))
  const single = ids.length === 1
  const { layout: _l, panes: _p, active: _a, ...rest } = p
  return single && active === MAIN_PANE ? { ...rest, open } : { ...rest, open, active, ...(single ? {} : { layout, panes: kept }) }
}

const parked = (p: SplitPlace) => ({ ...(p.panes ?? {}), [activeOf(p)]: p.open })

export function focusPane(p: SplitPlace, id: string): SplitPlace {
  if (id === activeOf(p) || !leaves(layoutOf(p)).includes(id)) return p
  const panes = parked(p)
  return tidy(p, layoutOf(p), id, panes[id] ?? null, panes)
}

export function dropFile(p: SplitPlace, target: string, zone: DropZone, file: string, id = `p${Date.now().toString(36)}`): SplitPlace {
  if (zone === 'center') return { ...focusPane(p, target), open: file }
  return tidy(p, splitAt(layoutOf(p), target, zone, id), id, file, parked(p))
}

export function closePane(p: SplitPlace, id: string): SplitPlace {
  const layout = without(layoutOf(p), id)
  if (!layout) return { ...p, open: null }
  const panes = parked(p)
  const active = id === activeOf(p) ? leaves(layout)[0] : activeOf(p)
  return tidy(p, layout, active, panes[active] ?? null, panes)
}

export const isSplit = (p: SplitPlace): boolean => leaves(layoutOf(p)).length > 1

export function tabsOf(p: SplitPlace, id: string): string[] {
  const shown = fileIn(p, id)
  const kept = p.tabs?.[id] ?? []
  return shown && !kept.includes(shown) ? [...kept, shown] : kept
}

export function syncTabs(p: SplitPlace): SplitPlace {
  const ids = leaves(layoutOf(p))
  const next = Object.fromEntries(ids.map((id) => [id, tabsOf(p, id)]).filter(([, t]) => t.length > 0))
  const before = p.tabs ?? {}
  const same = Object.keys(next).length === Object.keys(before).length && Object.entries(next).every(([k, t]) => (before[k] ?? []).join('\n') === (t as string[]).join('\n'))
  return same ? p : { ...p, tabs: next }
}

export function showTab(p: SplitPlace, id: string, file: string): SplitPlace {
  return syncTabs({ ...focusPane(p, id), open: file })
}

export function closeTab(p: SplitPlace, id: string, file: string): SplitPlace {
  const all = tabsOf(p, id)
  const rest = all.filter((f) => f !== file)
  const q = { ...p, tabs: { ...(p.tabs ?? {}), [id]: rest } }
  if (fileIn(p, id) !== file) return q
  const next = rest[Math.min(all.indexOf(file), rest.length - 1)] ?? null
  if (!next && isSplit(p)) return syncTabs(closePane(q, id))
  return { ...focusPane(q, id), open: next }
}

export function dropTabEverywhere(p: SplitPlace, file: string): SplitPlace {
  return leaves(layoutOf(p)).reduce((q, id) => (tabsOf(q, id).includes(file) ? closeTab(q, id, file) : q), p)
}

export function zoneAt(r: DOMRect, x: number, y: number): DropZone {
  const d: [DropZone, number][] = [
    ['left', (x - r.left) / r.width],
    ['right', (r.right - x) / r.width],
    ['top', (y - r.top) / r.height],
    ['bottom', (r.bottom - y) / r.height]
  ]
  const [zone, near] = d.reduce((m, c) => (c[1] < m[1] ? c : m))
  return near < 0.25 ? zone : 'center'
}
