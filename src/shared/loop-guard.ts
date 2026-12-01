export interface RateLimit {
  perSecond: number
  seconds: number
  burst: number
}

export interface Bucket {
  sec: number
  n: number
  over: number
}

export const CALL_LIMIT: RateLimit = { perSecond: 20, seconds: 3, burst: 150 }
export const METHOD_LIMIT: RateLimit = { perSecond: 120, seconds: 3, burst: 600 }
export const COMMIT_LIMIT: RateLimit = { perSecond: 50, seconds: 15, burst: 1000 }
export const INPUT_QUIET_MS = 2_000
export const BLOCK_MS = 15_000
export const FREEZE_GUARD_KEY = 'freezeGuard'
export const FREEZE_GUARD_ABOUT = 'Freeze guard: stops a part of the window that loops (calls or redraws) and pops up the recovery dialog when the window hangs, crashes or runs hot. Off by default so live iteration is never interrupted; View › Recover Window… and window.recover work either way'

export function counted(prev: Bucket | undefined, nowMs: number, limit: RateLimit): { bucket: Bucket; tripped: boolean } {
  const sec = Math.floor(nowMs / 1000)
  const bucket: Bucket =
    prev && prev.sec === sec
      ? { sec, n: prev.n + 1, over: prev.over }
      : { sec, n: 1, over: prev && prev.sec === sec - 1 && prev.n > limit.perSecond ? prev.over + 1 : 0 }
  const tripped = bucket.n > limit.burst || (bucket.n > limit.perSecond && bucket.over + 1 >= limit.seconds)
  return { bucket, tripped }
}

export const rateOf = (b: Bucket | undefined, nowMs: number): number => (b && Math.floor(nowMs / 1000) - b.sec <= 1 ? b.n : 0)

export function callKey(method: string, args: unknown[]): string {
  let shown = ''
  try {
    shown = JSON.stringify(args) ?? ''
  } catch {
    shown = String(args.length)
  }
  return shown.length > 160 ? `${method}(${shown.slice(0, 160)}…)` : `${method}(${shown})`
}

export function innerCalls(method: string, args: unknown[]): { method: string; args: unknown[] }[] {
  if (method === 'poll.ifChanged' && typeof args[0] === 'string') return [{ method: args[0], args: Array.isArray(args[1]) ? args[1] : [] }]
  if (method === 'poll.batch' && Array.isArray(args[0]))
    return (args[0] as unknown[]).flatMap((a) => (Array.isArray(a) && typeof a[0] === 'string' ? [{ method: a[0] as string, args: Array.isArray(a[1]) ? (a[1] as unknown[]) : [] }] : []))
  return [{ method, args }]
}

export function heldUntil(blocked: ReadonlyMap<string, number>, method: string, args: unknown[], nowMs: number): number | null {
  const live = (k: string) => {
    const u = blocked.get(k)
    return u && u > nowMs ? u : null
  }
  const own = live(callKey(method, args))
  if (own) return own
  const inner = innerCalls(method, args).map((c) => live(callKey(c.method, c.args)) ?? live(c.method))
  return inner.length && inner.every((u) => u !== null) ? Math.min(...(inner as number[])) : null
}

export type TripKind = 'call' | 'method' | 'commit'

export interface LoopTrip {
  kind: TripKind
  key: string
  rate: number
  region: string | null
  stack: string
  at: number
  window: 'main' | 'float' | 'browser'
  url: string
}

export function describeTrip(t: Pick<LoopTrip, 'kind' | 'key' | 'rate' | 'region'>): string {
  const where = t.region ? ` in ${t.region}` : ''
  if (t.kind === 'commit') return `${t.region ?? t.key} re-rendered ${t.rate} times a second with no input`
  if (t.kind === 'method') return `the window called ${t.key} ${t.rate} times a second${where}`
  return `the window called ${t.key} ${t.rate} times a second${where}`
}

export interface Hot {
  id: number
  depth: number
  rate: number
}

export function pickHot(candidates: Hot[], minRate: number): Hot | null {
  const hot = candidates.filter((c) => c.rate >= minRate)
  if (!hot.length) return null
  return hot.sort((a, b) => b.depth - a.depth || b.rate - a.rate)[0]
}
