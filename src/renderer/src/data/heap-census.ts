import { moduleCopies, moduleCopy } from './module-copy'

type Count = () => unknown
const registered = moduleCopy('heap-census').keep('registered', () => new Map<string, Count>())

export function countMemory(name: string, get: Count): void {
  registered.set(name, get)
}

type Counter = { listeners: Record<string, number>; intervals: number; timeouts: number; since: number; hotUpdates: number; hotModules: Record<string, number> }
const G = window as unknown as { __neurathCounter?: Counter }
const counter: Counter = (G.__neurathCounter ??= installCounter())
import.meta.hot?.on('vite:beforeUpdate', (p: { updates: { path: string; acceptedPath: string }[] }) => {
  for (const u of p.updates) {
    counter.hotUpdates++
    counter.hotModules[u.acceptedPath] = (counter.hotModules[u.acceptedPath] ?? 0) + 1
  }
})

function installCounter(): Counter {
  const c: Counter = { listeners: {}, intervals: 0, timeouts: 0, since: Date.now(), hotUpdates: 0, hotModules: {} }
  const where = (t: EventTarget) => (t === window ? 'window' : t === document ? 'document' : t === document.body ? 'body' : null)
  const proto = EventTarget.prototype
  const add = proto.addEventListener
  const remove = proto.removeEventListener
  try {
    proto.addEventListener = function (this: EventTarget, type: string, ...rest: unknown[]) {
      const w = where(this)
      if (w) c.listeners[`${w}:${type}`] = (c.listeners[`${w}:${type}`] ?? 0) + 1
      return (add as (...a: unknown[]) => void).call(this, type, ...rest)
    }
    proto.removeEventListener = function (this: EventTarget, type: string, ...rest: unknown[]) {
      const w = where(this)
      if (w) c.listeners[`${w}:${type}`] = (c.listeners[`${w}:${type}`] ?? 0) - 1
      return (remove as (...a: unknown[]) => void).call(this, type, ...rest)
    }
    const si = window.setInterval
    const ci = window.clearInterval
    const live = new Set<unknown>()
    window.setInterval = ((...a: Parameters<typeof setInterval>) => {
      const id = si(...a)
      live.add(id)
      c.intervals = live.size
      return id
    }) as typeof setInterval
    window.clearInterval = ((id?: number) => {
      live.delete(id)
      c.intervals = live.size
      return ci(id)
    }) as typeof clearInterval
  } catch {
  }
  return c
}

const STRING = 16
const OBJECT = 24
const SLOT = 8
const YIELD_MS = 12
const MAX_OBJECTS = 4_000_000

interface Bucket {
  bytes: number
  objects: number
  strings: number
}

function isFiber(o: object): boolean {
  return 'stateNode' in o && 'return' in o && 'tag' in o && 'memoizedProps' in o
}

function nameOf(f: { type?: unknown; elementType?: unknown; tag?: number }): string {
  const t = (f.type ?? f.elementType) as { displayName?: string; name?: string; render?: { displayName?: string; name?: string }; type?: { displayName?: string; name?: string } } | string | null
  if (typeof t === 'string') return t
  if (typeof t === 'function') return (t as { displayName?: string; name?: string }).displayName || (t as { name?: string }).name || 'anonymous'
  if (t && typeof t === 'object') return t.displayName || t.render?.displayName || t.render?.name || t.type?.displayName || t.type?.name || `tag${f.tag}`
  return `tag${f.tag}`
}

export interface MemoryReading {
  at: string
  heapMb: number | null
  heapTotalMb: number | null
  dom: number
  fibers: number
  detachedFiberNodes: number
  walkedMb: number
  objects: number
  tookMs: number
  capped: boolean
  buckets: [string, number, number, number][]
  listeners: Record<string, number>
  intervals: number
  countingSince: string
  hotUpdates: number
  moduleCopies: Record<string, number>
  hotModules: Record<string, number>
}

export async function memoryReading(top = 40): Promise<MemoryReading> {
  const start = performance.now()
  const seen = new WeakSet<object>()
  const buckets = new Map<string, Bucket>()
  let objects = 0
  let capped = false
  let sliceStart = performance.now()
  const pause = async () => {
    if (performance.now() - sliceStart < YIELD_MS) return
    await new Promise((r) => setTimeout(r, 0))
    sliceStart = performance.now()
  }

  const measure = async (name: string, root: unknown) => {
    const b = buckets.get(name) ?? { bytes: 0, objects: 0, strings: 0 }
    buckets.set(name, b)
    const stack: unknown[] = [root]
    while (stack.length) {
      if (objects > MAX_OBJECTS) {
        capped = true
        return
      }
      if ((objects & 1023) === 0) await pause()
      const v = stack.pop()
      if (typeof v === 'string') {
        b.bytes += STRING + v.length
        b.strings++
        continue
      }
      if (v === null || typeof v !== 'object') continue
      if (seen.has(v)) continue
      seen.add(v)
      objects++
      b.objects++
      if (v instanceof Node || v instanceof Window || isFiber(v)) {
        b.bytes += OBJECT
        continue
      }
      if (ArrayBuffer.isView(v)) {
        b.bytes += OBJECT + v.byteLength
        continue
      }
      if (v instanceof ArrayBuffer) {
        b.bytes += OBJECT + v.byteLength
        continue
      }
      if (Array.isArray(v)) {
        b.bytes += OBJECT + SLOT * v.length
        for (let i = 0; i < v.length; i++) stack.push(v[i])
        continue
      }
      if (v instanceof Map) {
        b.bytes += OBJECT + 3 * SLOT * v.size
        for (const [k, x] of v) stack.push(k, x)
        continue
      }
      if (v instanceof Set) {
        b.bytes += OBJECT + 2 * SLOT * v.size
        for (const x of v) stack.push(x)
        continue
      }
      if (v instanceof Promise || v instanceof WeakMap || v instanceof WeakSet || v instanceof WeakRef) {
        b.bytes += OBJECT
        continue
      }
      let keys: string[]
      try {
        keys = Object.keys(v)
      } catch {
        continue
      }
      b.bytes += OBJECT + 2 * SLOT * keys.length
      for (const k of keys) {
        if (k === '_owner' || k === '_store') continue
        try {
          stack.push((v as Record<string, unknown>)[k])
        } catch {}
      }
    }
  }

  for (const [name, get] of registered) {
    let roots: unknown
    try {
      roots = get()
    } catch {
      continue
    }
    await measure(`cache:${name}`, roots)
  }

  let fibers = 0
  let detached = 0
  const container = document.getElementById('root') as (HTMLElement & Record<string, unknown>) | null
  const key = container ? Object.keys(container).find((k) => k.startsWith('__reactContainer$')) : undefined
  type F = { child: F | null; sibling: F | null; memoizedState: unknown; memoizedProps: unknown; stateNode: unknown; tag: number; type?: unknown; elementType?: unknown }
  const rootFiber = key ? (container![key] as F | undefined) : undefined
  const todo: F[] = rootFiber ? [rootFiber] : []
  while (todo.length && !capped) {
    const f = todo.pop()!
    fibers++
    if ((fibers & 255) === 0) await pause()
    if (f.stateNode instanceof Node && !f.stateNode.isConnected) detached++
    const name = `react:${nameOf(f)}`
    if (f.tag === 0 || f.tag === 11 || f.tag === 15 || f.tag === 14) {
      for (let h = f.memoizedState as { memoizedState: unknown; next: unknown } | null; h; h = h.next as typeof h) {
        const s = h.memoizedState as { deps?: unknown; create?: unknown } | null
        await measure(name, s && typeof s === 'object' && 'create' in s ? s.deps : s)
      }
    } else if (f.tag === 1) {
      await measure(name, (f.stateNode as { state?: unknown } | null)?.state)
    }
    if (f.tag === 10) await measure(`context:${nameOf(f)}`, (f.memoizedProps as { value?: unknown } | null)?.value)
    if (f.sibling) todo.push(f.sibling)
    if (f.child) todo.push(f.child)
  }

  for (const k of Object.keys(window)) {
    if (k === '__neurathCounter') continue
    let v: unknown
    try {
      v = (window as unknown as Record<string, unknown>)[k]
    } catch {
      continue
    }
    if (v && typeof v === 'object' && !(v instanceof Node)) await measure(`window.${k}`, v)
  }

  const mem = (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } }).memory
  const mb = (n: number) => Math.round((n / 1048576) * 10) / 10
  const all = [...buckets].filter(([, b]) => b.bytes > 0)
  const walked = all.reduce((a, [, b]) => a + b.bytes, 0)
  return {
    at: new Date().toISOString(),
    heapMb: mem ? mb(mem.usedJSHeapSize) : null,
    heapTotalMb: mem ? mb(mem.totalJSHeapSize) : null,
    dom: document.getElementsByTagName('*').length,
    fibers,
    detachedFiberNodes: detached,
    walkedMb: mb(walked),
    objects,
    tookMs: Math.round(performance.now() - start),
    capped,
    buckets: all
      .sort((a, b) => b[1].bytes - a[1].bytes)
      .slice(0, top)
      .map(([n, b]) => [n, Math.round(b.bytes / 1024), b.objects, b.strings]),
    listeners: Object.fromEntries(Object.entries(counter.listeners).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])),
    intervals: counter.intervals,
    countingSince: new Date(counter.since).toISOString(),
    hotUpdates: counter.hotUpdates,
    moduleCopies: moduleCopies(),
    hotModules: Object.fromEntries(Object.entries(counter.hotModules).sort((a, b) => b[1] - a[1]).slice(0, 20))
  }
}
