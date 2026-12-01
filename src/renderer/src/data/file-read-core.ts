export type Content =
  | { ok: true; kind: 'text'; text: string; size: number; truncated: boolean; offset?: number; mtime?: number }
  | { ok: true; kind: 'binary'; size: number; mtime?: number }
  | { ok: false; error: string }

export interface ReadState<P> {
  inflight: Map<string, P>
  last: Map<string, Content>
  at: Map<string, number>
}

export const KEEP = 64
export const FRESH_MS = 1500

export function freshKept<P>(s: ReadState<P>, key: string, now: number, maxAge = FRESH_MS): Content | undefined {
  const at = s.at.get(key)
  return at !== undefined && now - at <= maxAge ? s.last.get(key) : undefined
}

export const readKey = (remote: boolean, root: string, path: string): string => `${remote ? 'devbox' : 'mac'}\u0000${root}\u0000${path}`

export const emptyState = <P>(): ReadState<P> => ({ inflight: new Map(), last: new Map(), at: new Map() })

export function joinOrStart<P>(s: ReadState<P>, key: string, start: () => P): { promise: P; started: boolean } {
  const had = s.inflight.get(key)
  if (had !== undefined) return { promise: had, started: false }
  const promise = start()
  s.inflight.set(key, promise)
  return { promise, started: true }
}

export function settle<P>(s: ReadState<P>, key: string, promise: P): void {
  if (s.inflight.get(key) === promise) s.inflight.delete(key)
}

export function sameVersion(a: Content | undefined, b: Content): boolean {
  if (!a || !a.ok || !b.ok || a.kind !== b.kind) return false
  if (a.mtime === undefined || b.mtime === undefined) return a.kind === 'text' && b.kind === 'text' && a.text === b.text && a.truncated === b.truncated
  return a.mtime === b.mtime && a.size === b.size
}

export function remember<P>(s: ReadState<P>, key: string, c: Content, keep = KEEP, now = 0): Content {
  const had = s.last.get(key)
  if (!c.ok) return c
  const shown = sameVersion(had, c) ? (had as Content) : c
  s.last.delete(key)
  s.last.set(key, shown)
  s.at.set(key, now)
  while (s.last.size > keep) {
    const oldest = s.last.keys().next().value as string
    s.last.delete(oldest)
    s.at.delete(oldest)
  }
  return shown
}
