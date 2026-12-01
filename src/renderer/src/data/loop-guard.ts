import { BLOCK_MS, CALL_LIMIT, COMMIT_LIMIT, INPUT_QUIET_MS, METHOD_LIMIT, FREEZE_GUARD_KEY, callKey, counted, describeTrip, heldUntil, innerCalls, pickHot, rateOf, type Bucket, type LoopTrip, type TripKind } from '../../../shared/loop-guard'
import { moduleCopy } from './module-copy'
import { loadPersistent } from './persist'

type Call = <T = unknown>(method: string, ...args: unknown[]) => Promise<T>
type Check = (method: string, args: unknown[]) => string | null
interface Region {
  id: number
  region: string
  depth: number
  bucket?: Bucket
  freeze: (t: LoopTrip) => void
}

const NAMESPACES = ['sessions', 'agent', 'agents', 'files', 'attachments', 'runlog']
const REPORT_GAP_MS = 10_000
const HOT_REGION_RATE = 5

const copy = moduleCopy('loop-guard')
const calls = copy.keep('calls', () => new Map<string, Bucket>())
const methods = copy.keep('methods', () => new Map<string, Bucket>())
const blocked = copy.keep('blocked', () => new Map<string, number>())
const regions = copy.keep('regions', () => new Map<number, Region>())
const trips = copy.keep('trips', () => [] as LoopTrip[])
const listeners = copy.keep('listeners', () => new Set<(t: LoopTrip) => void>())
const clock = copy.keep('clock', () => ({ lastInput: 0, lastReport: 0, seq: 0 }))
const pending = new Set<number>()
const ac = new AbortController()
copy.onReplace(() => ac.abort())
for (const type of ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart', 'input', 'scroll'])
  window.addEventListener(type, () => (clock.lastInput = Date.now()), { capture: true, passive: true, signal: ac.signal })

const windowKind = (): LoopTrip['window'] => (!/Electron/.test(navigator.userAgent) ? 'browser' : /float/.test(location.hash) ? 'float' : 'main')

const W = window as unknown as { __neurathLoopCheck?: Check; __neurathLoopHeld?: Check;__neurathLoopOrig?: Call; neurath: Record<string, unknown> }

function report(t: LoopTrip): void {
  trips.push(t)
  if (trips.length > 20) trips.shift()
  console.error(`[neurath] loop guard: ${describeTrip(t)}; stopped it.`, `\n${t.stack}`)
  for (const l of listeners) l(t)
  if (t.at - clock.lastReport < REPORT_GAP_MS) return
  clock.lastReport = t.at
  void W.__neurathLoopOrig?.('window.trip', t).catch(() => undefined)
}

function trip(kind: TripKind, key: string, rate: number, region: Region | null): LoopTrip {
  return { kind, key, rate, region: region?.region ?? null, stack: (new Error().stack ?? '').split('\n').slice(2, 14).join('\n'), at: Date.now(), window: windowKind(), url: location.hash || '/' }
}

function hottest(): Region | null {
  const now = Date.now()
  const hot = pickHot([...regions.values()].map((r) => ({ id: r.id, depth: r.depth, rate: rateOf(r.bucket, now) })), HOT_REGION_RATE)
  return hot ? (regions.get(hot.id) ?? null) : null
}

function freeze(r: Region, t: LoopTrip): void {
  r.bucket = undefined
  r.freeze(t)
}

const guardOn = (): boolean => loadPersistent<boolean>(FREEZE_GUARD_KEY, false) === true

const held: Check = (method, args) => {
  if (!guardOn()) return null
  const now = Date.now()
  const until = heldUntil(blocked, method, args, now)
  return until ? `Stopped by the loop guard: ${method} was called too often; it is held for ${Math.ceil((until - now) / 1000)} s more.` : null
}

const check: Check = (method, args) => {
  if (!guardOn()) return null
  const now = Date.now()
  const no = held(method, args)
  if (no) return no
  for (const c of innerCalls(method, args)) {
    const key = callKey(c.method, c.args)
    const one = counted(calls.get(key), now, CALL_LIMIT)
    calls.set(key, one.bucket)
    const all = counted(methods.get(c.method), now, METHOD_LIMIT)
    methods.set(c.method, all.bucket)
    if (calls.size > 4000) calls.clear()
    if (!one.tripped && !all.tripped) continue
    const kind: TripKind = one.tripped ? 'call' : 'method'
    const k = one.tripped ? key : c.method
    if ((blocked.get(k) ?? 0) > now) continue
    blocked.set(k, now + BLOCK_MS)
    if (c.method === method) blocked.set(key, now + BLOCK_MS)
    const r = hottest()
    const t = trip(kind, k, (one.tripped ? one.bucket : all.bucket).n, r)
    if (r) freeze(r, t)
    report(t)
  }
  return null
}
W.__neurathLoopCheck = check
W.__neurathLoopHeld = held

if (!W.__neurathLoopOrig && W.neurath) {
  const api = W.neurath
  const orig = (api.call as Call).bind(api)
  W.__neurathLoopOrig = orig
  const refuse = (why: string) => Promise.reject(new Error(why))
  const guarded = (<T,>(method: string, ...args: unknown[]): Promise<T> => {
    const no = W.__neurathLoopCheck?.(method, args)
    return no ? refuse(no) : orig<T>(method, ...args)
  }) as Call
  const wrapped: Record<string, unknown> = { ...api, call: guarded }
  for (const ns of NAMESPACES) {
    const group = api[ns] as Record<string, unknown> | undefined
    if (!group || typeof group !== 'object') continue
    wrapped[ns] = Object.fromEntries(
      Object.entries(group).map(([name, f]) => [
        name,
        typeof f === 'function' && !/^on[A-Z]/.test(name)
          ? (...a: unknown[]) => {
              const no = W.__neurathLoopCheck?.(`${ns}.${name}`, a)
              return no ? refuse(no) : (f as (...x: unknown[]) => unknown)(...a)
            }
          : f
      ])
    )
  }
  try {
    Object.defineProperty(window, 'neurath', { value: wrapped, configurable: true, writable: true })
  } catch {}
}

function decide(): void {
  const tripped = [...pending].map((id) => regions.get(id)).filter((r): r is Region => !!r)
  pending.clear()
  if (!tripped.length) return
  const r = tripped.sort((a, b) => b.depth - a.depth)[0]
  const t = trip('commit', r.region, r.bucket?.n ?? 0, r)
  for (const o of tripped) o.bucket = undefined
  freeze(r, t)
  report(t)
}

export function regionCommit(id: string): void {
  const r = regions.get(Number(id))
  if (!r || !guardOn()) return
  const now = Date.now()
  const c = counted(r.bucket, now, COMMIT_LIMIT)
  r.bucket = c.bucket
  if (!c.tripped || now - clock.lastInput < INPUT_QUIET_MS) return
  if (!pending.size) queueMicrotask(decide)
  pending.add(r.id)
}

export const nextRegionId = (): number => ++clock.seq

export function guardRegion(id: number, region: string, depth: number, onFreeze: (t: LoopTrip) => void): () => void {
  regions.set(id, { id, region, depth, freeze: onFreeze })
  return () => void regions.delete(id)
}

export function clearRegion(id: number): void {
  const r = regions.get(id)
  if (r) r.bucket = undefined
  const now = Date.now()
  for (const [k, until] of blocked) if (until <= now + BLOCK_MS) blocked.delete(k)
}

export function onLoopTrip(f: (t: LoopTrip) => void): () => void {
  listeners.add(f)
  return () => void listeners.delete(f)
}

export const loopTrips = (): LoopTrip[] => trips.slice()

export function openRecovery(reason: string): Promise<unknown> {
  return (W.__neurathLoopOrig ?? (window.neurath.call as Call))('window.recover', 'dialog', reason)
}

;(window as unknown as { __neurathLoopGuard?: unknown }).__neurathLoopGuard = { trips: loopTrips, limits: { call: CALL_LIMIT, method: METHOD_LIMIT, commit: COMMIT_LIMIT } }
