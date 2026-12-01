import type { AgentView } from '../../../shared/agent'
import { SHOWN_ITEMS } from './transcript'
import { countMemory } from './heap-census'
import { moduleCopy } from './module-copy'
import { everyVisible } from './visible'

export interface KeptView {
  limit: number
  view: AgentView
}

const SAVED = 'neurath.chat-views'
const SAVED_FOR_MS = 6 * 3600_000
const SAVED_MAX = 1_500_000
const CHATS_KEPT = 30
const ITEMS_KEPT = SHOWN_ITEMS

interface Store {
  last: KeptView | null
  views: Map<string, KeptView>
}

function saved(): Store {
  const none: Store = { last: null, views: new Map() }
  try {
    const raw = localStorage.getItem(SAVED)
    const s = raw ? (JSON.parse(raw) as { at: number; last: KeptView | null; views: [string, KeptView][] }) : null
    if (!s || Date.now() - s.at > SAVED_FOR_MS) return none
    return { last: s.last, views: new Map(s.views) }
  } catch {
    return none
  }
}

const copy = moduleCopy('chat-views')
const store = copy.keep<Store>('store', saved)
countMemory('chat-views', () => store)

const smaller = new WeakMap<AgentView, AgentView>()
function small(view: AgentView): AgentView {
  const gap = view.items.map((i) => i.kind === 'event' && !!i.gap).lastIndexOf(true)
  const drop = Math.max(view.items.length - ITEMS_KEPT, gap + 1)
  if (drop <= 0) return view
  let v = smaller.get(view)
  if (!v) {
    const items = view.items.slice(drop)
    smaller.set(view, (v = { ...view, items, omitted: gap < 0 ? view.omitted + drop : (items[0]?.index ?? view.omitted + drop) }))
  }
  return v
}

const json = new WeakMap<object, string>()
function stringify(x: object): string {
  let s = json.get(x)
  if (s === undefined) json.set(x, (s = JSON.stringify(x)))
  return s
}

let dirty = false
function save(): void {
  dirty = false
  try {
    const last = store.last ? stringify(store.last) : 'null'
    let size = last.length + 64
    if (size > SAVED_MAX) return localStorage.removeItem(SAVED)
    const parts: string[] = []
    for (const kept of [...store.views].reverse()) {
      const part = `[${JSON.stringify(kept[0])},${stringify(kept[1])}]`
      if (size + part.length + 1 > SAVED_MAX) break
      size += part.length + 1
      parts.unshift(part)
    }
    localStorage.setItem(SAVED, `{"at":${Date.now()},"last":${last},"views":[${parts.join(',')}]}`)
  } catch {}
}
const saveIfHidden = () => document.hidden && dirty && save()
window.addEventListener('pagehide', save)
const stopSaving = everyVisible(() => dirty && save(), 30_000)
document.addEventListener('visibilitychange', saveIfHidden)
copy.onReplace(() => {
  window.removeEventListener('pagehide', save)
  document.removeEventListener('visibilitychange', saveIfHidden)
  stopSaving()
  if (dirty) save()
})

const hashes = new WeakMap<AgentView, { hash: string; base: AgentView }>()

export function viewHash(v: AgentView | null | undefined): { hash: string; base: AgentView } | undefined {
  return v ? hashes.get(v) : undefined
}

export function markViewHash(v: AgentView, hash: string, base: AgentView = v): void {
  hashes.set(v, { hash, base })
}

export function keptView(fixed: string | undefined): KeptView | null {
  return (fixed ? store.views.get(fixed) : store.last) ?? null
}

export function keptChat(id: string): KeptView | null {
  return store.views.get(id) ?? null
}

const REWOUND_MS = 60_000
const SAME_MOMENT_MS = 2000
const rewound = new Map<string, number>()

export function rewoundChat(id: string): void {
  rewound.set(id, Date.now())
  if (store.views.delete(id)) dirty = true
}

function lastItemAt(v: AgentView): number {
  for (let i = v.items.length - 1; i >= 0; i--) {
    const t = (v.items[i] as { time?: string | null }).time
    if (t) return Date.parse(t) || 0
  }
  return 0
}

export function olderView(next: AgentView, prev: AgentView | null | undefined): boolean {
  if (!prev || prev.partial || next.partial || next.forkPreview || prev.forkPreview) return false
  const id = next.status.sessionId
  if (!id || id !== prev.status.sessionId) return false
  if (Date.now() - (rewound.get(id) ?? 0) < REWOUND_MS) return false
  return lastItemAt(next) < lastItemAt(prev) - SAME_MOMENT_MS
}

export function newerView(next: AgentView, prev: AgentView): boolean {
  return lastItemAt(next) > lastItemAt(prev) + SAME_MOMENT_MS
}

export function keepView(fixed: string | undefined, limit: number, full: AgentView | null): void {
  const view = full && small(full)
  const id = view?.status.sessionId
  const prev = id ? store.views.get(id) : undefined
  if (view && prev && olderView(view, prev.view)) return
  if (fixed ? !!id && prev?.view !== view : store.last?.view !== view) dirty = true
  if (!fixed && store.last?.view !== view) store.last = view ? { limit, view } : null
  if (!view || !id) return
  store.views.delete(id)
  store.views.set(id, prev?.view === view && prev.limit === limit ? prev : { limit, view })
  if (store.views.size > CHATS_KEPT) store.views.delete(store.views.keys().next().value!)
}
