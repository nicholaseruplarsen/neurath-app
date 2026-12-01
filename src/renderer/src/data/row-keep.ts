export interface KeptRow {
  key: string
  item: object
  execution: string
  live: boolean
}

const versions = new WeakMap<object, string>()

export function itemVersion(item: object): string {
  let v = versions.get(item)
  if (v === undefined) {
    v = JSON.stringify(item)
    versions.set(item, v)
  }
  return v
}

export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false
    return true
  }
  if (Array.isArray(b)) return false
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  let n = 0
  for (const k in x) {
    if (x[k] === undefined) continue
    n++
    if (!sameValue(x[k], y[k])) return false
  }
  for (const k in y) if (y[k] !== undefined) n--
  return n === 0
}

const matched = new WeakMap<object, object>()
function sameItem(was: object, next: object): boolean {
  if (was === next || matched.get(next) === was) return true
  if (!sameValue(was, next)) return false
  matched.set(next, was)
  return true
}

export function keepRows<R extends KeptRow>(prev: readonly R[] | null, next: R[]): R[] {
  if (!prev?.length) return next
  let same = prev.length === next.length
  let old: Map<string, R> | null = null
  const out = next.map((r, i) => {
    const was = prev[i]?.key === r.key ? prev[i] : (old ??= new Map(prev.map((p) => [p.key, p]))).get(r.key)
    const kept = was && was.execution === r.execution && was.live === r.live && sameItem(was.item, r.item) ? was : r
    if (kept !== prev[i]) same = false
    return kept
  })
  return same ? (prev as R[]) : out
}

export function keepById<T extends { id: string }>(prev: readonly T[] | null | undefined, next: T[]): T[] {
  if (!prev?.length) return next
  const old = new Map(prev.map((r) => [r.id, r]))
  return next.map((r) => {
    const was = old.get(r.id)
    return was && itemVersion(was) === itemVersion(r) ? was : r
  })
}
