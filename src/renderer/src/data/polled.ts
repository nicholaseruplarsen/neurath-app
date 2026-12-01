import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { everyVisible, idleForMs } from './visible'
import { chatsPaceMs, sharedEveryMs } from './poll-plan'
import { afterWake, heavyPoll } from './wake'
import { journalAwait, journalContent, journalPoll } from './journal'
import { countMemory } from './heap-census'
import { moduleCopy } from './module-copy'
import { applyListPatch, type ListPatch } from '../../../shared/list-patch'
import { BATCHED_POLL, batchedPoll } from './poll-batch'
import { openingLeft } from './opening'
import { chatStamps, idlePollDue, polledChatOf } from './idle-poll'

const SAVED = 'neurath.polled'
const SAVED_FOR_MS = 60_000
const SAVED_MAX = 2_000_000

function saved(): [string, unknown][] {
  try {
    const raw = sessionStorage.getItem(SAVED)
    sessionStorage.removeItem(SAVED)
    const s = raw ? (JSON.parse(raw) as { at: number; entries: [string, unknown][] }) : null
    return s && Date.now() - s.at < SAVED_FOR_MS ? s.entries : []
  } catch {
    return []
  }
}

const copy = moduleCopy('polled')
const carried = copy.has('last')
const last = copy.keep('last', () => new Map<string, unknown>(saved()))

function save(): void {
  try {
    const text = JSON.stringify({ at: Date.now(), entries: [...last] })
    if (text.length <= SAVED_MAX) sessionStorage.setItem(SAVED, text)
  } catch {}
}
window.addEventListener('pagehide', save)
copy.onReplace(() => window.removeEventListener('pagehide', save))

const KEPT_DB = 'neurath-polled'
const KEPT_MAX = 5_000_000
const KEPT_FOR_MS = 24 * 3600_000
const KEPT_EVERY_MS = 30_000
type Kept = { key: string; at: number; size: number; value: unknown }
const answered = copy.keep('answered', () => new Map<string, { at: number; size: number }>())
const onRestored = new Set<() => void>()
let restoring = !carried

function keptDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(KEPT_DB, 1)
    open.onupgradeneeded = () => open.result.createObjectStore('answers')
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
}

if (restoring)
  void keptDb()
    .then(
      (db) =>
        new Promise<void>((resolve) => {
          const get = db.transaction('answers').objectStore('answers').get('all')
          get.onsuccess = () => {
            const now = Date.now()
            for (const k of (get.result as Kept[] | undefined) ?? [])
              if (now - k.at < KEPT_FOR_MS && !last.has(k.key)) {
                last.set(k.key, k.value)
                answered.set(k.key, { at: k.at, size: k.size })
              }
            db.close()
            resolve()
          }
          get.onerror = () => resolve()
        })
    )
    .catch(() => undefined)
    .finally(() => {
      restoring = false
      for (const f of onRestored) f()
      onRestored.clear()
    })

let keptDirty = false
let keptTimer: ReturnType<typeof setTimeout> | null = null
function keepLater(): void {
  keptDirty = true
  if (keptTimer) return
  keptTimer = setTimeout(() => requestIdleCallback(() => void keepNow(), { timeout: 10_000 }), KEPT_EVERY_MS)
}
async function keepNow(): Promise<void> {
  keptTimer = null
  if (!keptDirty) return
  keptDirty = false
  const all: Kept[] = []
  let total = 0
  for (const [key, a] of [...answered].sort((x, y) => y[1].at - x[1].at)) {
    if (!last.has(key) || !a.size || total + a.size > KEPT_MAX) continue
    total += a.size
    all.push({ key, at: a.at, size: a.size, value: last.get(key) })
  }
  try {
    const db = await keptDb()
    const tx = db.transaction('answers', 'readwrite')
    tx.objectStore('answers').put(all, 'all')
    tx.oncomplete = tx.onerror = () => db.close()
  } catch {
  }
}

export interface Polled<T> {
  value: T | null
  error: string | null
  loaded: boolean
  reload: () => Promise<void>
}

const SHARED_FOR_MS = 1000
const shared = new Map<string, { at: number; answer: Promise<[unknown, string]> }>()
const versions = copy.keep('versions', () => new Map<string, string>())

const POLL = 'poll.ifChanged'
let plainUntil = 0
const sizes = new Map<string, number>()
const fullSizes = new Map<string, number>()

export interface BackendPoll<T> {
  (): Promise<T>
  poll: { method: string; args: unknown[]; list?: boolean }
}
export function backendPoll<T>(method: string, ...args: unknown[]): BackendPoll<T> {
  const load = (() => window.neurath.call<T>(method, ...args)) as BackendPoll<T>
  load.poll = { method, args }
  return load
}
export function backendListPoll<T extends unknown[]>(method: string, ...args: unknown[]): BackendPoll<T> {
  const load = backendPoll<T>(method, ...args)
  load.poll.list = true
  return load
}

export async function callIfChanged<T>(method: string, args: unknown[], since: string | null): Promise<{ hash: string | null; bytes?: number; value?: T }> {
  if (Date.now() >= plainUntil)
    try {
      return await window.neurath.call<{ hash: string; bytes?: number; value?: T }>(POLL, method, args, since ?? undefined)
    } catch (e) {
      if (!/unknown backend method poll\.ifChanged/.test(e instanceof Error ? e.message : String(e))) throw e
      plainUntil = Date.now() + 60_000
    }
  return { hash: null, value: await window.neurath.call<T>(method, ...args) }
}

async function loadVersioned(key: string, load: () => Promise<unknown>): Promise<[unknown, string]> {
  const poll = (load as Partial<BackendPoll<unknown>>).poll
  if (poll && Date.now() >= plainUntil) {
    type Reply = { hash: string; bytes?: number; full?: number; value?: unknown; patch?: ListPatch }
    const since = last.has(key) ? versions.get(key) : undefined
    const mode = poll.list ? 'list' : undefined
    const send = (s: string | undefined) => (BATCHED_POLL.test(key) ? batchedPoll<Reply>([poll.method, poll.args, s, mode], inSlot) : window.neurath.call<Reply>(POLL, poll.method, poll.args, s, mode))
    try {
      let r = await send(since)
      if (r.patch && since !== undefined && since === versions.get(key)) {
        const value = applyListPatch(last.get(key), r.patch)
        if (value) r = { hash: r.hash, bytes: r.bytes, full: r.full, value }
      }
      if (!('value' in r)) {
        if (r.hash === versions.get(key) && last.has(key)) return [last.get(key), r.hash]
        r = await send(undefined)
      }
      sizes.set(key, r.bytes ?? 0)
      if (r.full) fullSizes.set(key, r.full)
      else fullSizes.delete(key)
      return [r.value, r.hash]
    } catch (e) {
      if (!/unknown backend method poll\.ifChanged/.test(e instanceof Error ? e.message : String(e))) throw e
      plainUntil = Date.now() + 60_000
    }
  }
  const v = await load()
  const json = JSON.stringify(v) ?? ''
  sizes.set(key, json.length)
  return [v, json]
}

const SLOTS = 3
const HOLD_MS = 1500
let free = SLOTS
const waiting: (() => void)[] = []
async function inSlot<T>(run: () => Promise<T>): Promise<T> {
  if (free > 0) free--
  else await new Promise<void>((r) => waiting.push(r))
  let given = false
  const release = () => {
    if (given) return
    given = true
    const next = waiting.shift()
    if (next) next()
    else free++
  }
  const timer = setTimeout(release, HOLD_MS)
  try {
    return await run()
  } finally {
    clearTimeout(timer)
    release()
  }
}

const FRESH_ON_MOUNT_MS = 5000
const REFRESH_AFTER_MOUNT_MS = 600
function startPolling(key: string, run: () => void): () => void {
  if (!last.has(key) && !restoring) {
    run()
    return () => undefined
  }
  let cancel: () => void = () => undefined
  let gone = false
  const begin = () => {
    if (gone) return
    if (!last.has(key)) return run()
    const age = Date.now() - (answered.get(key)?.at ?? 0)
    if (age < FRESH_ON_MOUNT_MS) return
    const t = setTimeout(() => !gone && (cancel = afterWake(run, heavyPoll(key))), REFRESH_AFTER_MOUNT_MS)
    cancel = () => clearTimeout(t)
  }
  if (restoring) onRestored.add(begin)
  else begin()
  return () => {
    gone = true
    onRestored.delete(begin)
    cancel()
  }
}

const tickers = new Map<string, { subs: Map<object, { ms: number; fn: () => void }>; ms: number | null; stop: () => void }>()
const PACES: Record<string, (ms: number) => number> = {
  'agent.chats': (ms) => Math.max(ms, chatsPaceMs(idleForMs(), document.hasFocus()))
}

let stampsOf: unknown = null
let stamps = new Map<string, string>()
function chatStamp(id: string): string | undefined {
  const chats = last.get('agent.chats')
  if (chats !== stampsOf) {
    stampsOf = chats
    stamps = chatStamps(Array.isArray(chats) ? (chats as { id: string }[]) : null)
  }
  return stamps.get(id)
}

export function idleGate(chat: () => string | null | undefined, open: boolean, fn: () => void): () => void {
  let lastStamp: string | undefined
  let ran = 0
  return () => {
    const id = chat()
    const stamp = id ? chatStamp(id) : undefined
    if (id && !idlePollDue({ hidden: document.hidden, idleMs: idleForMs(), open, stamp, lastStamp, sinceRunMs: Date.now() - ran })) return
    lastStamp = stamp
    ran = Date.now()
    fn()
  }
}

export function everyPolled(key: string, ms: number, fn: () => void): () => void {
  let t = tickers.get(key)
  if (!t) tickers.set(key, (t = { subs: new Map(), ms: null, stop: () => undefined }))
  const ticker = t
  const chat = polledChatOf(key)
  const tick = idleGate(() => chat, false, () => { for (const s of [...ticker.subs.values()]) s.fn() })
  const id = {}
  const replan = () => {
    const ms = sharedEveryMs([...ticker.subs.values()].map((s) => s.ms))
    if (ms === ticker.ms) return
    ticker.stop()
    ticker.ms = ms
    ticker.stop = ms === null ? () => undefined : everyVisible(tick, ms, heavyPoll(key), false, PACES[key])
    if (ms === null) tickers.delete(key)
  }
  ticker.subs.set(id, { ms, fn })
  replan()
  return () => {
    ticker.subs.delete(id)
    replan()
  }
}

function ask(key: string, load: () => Promise<unknown>, force: boolean): Promise<[unknown, string]> {
  const s = shared.get(key)
  if (!force && s && Date.now() - s.at < SHARED_FOR_MS) return s.answer
  let start = performance.now()
  const refresh = !force && last.has(key) && !BATCHED_POLL.test(key)
  const go = () => {
    start = performance.now()
    return refresh ? inSlot(() => loadVersioned(key, load)) : loadVersioned(key, load)
  }
  const wait = refresh ? openingLeft() : 0
  const answer = (wait > 0 ? new Promise<void>((r) => setTimeout(r, wait)).then(go) : go()).then(([v, version]) => {
    const changed = version !== versions.get(key)
    journalPoll(key, performance.now() - start, changed ? (sizes.get(key) ?? 0) : 0)
    last.set(key, v)
    versions.set(key, version)
    const size = fullSizes.get(key) ?? sizes.get(key)
    answered.set(key, { at: Date.now(), size: (changed ? size : answered.get(key)?.size) ?? size ?? 0 })
    if (changed) keepLater()
    return [v, version] as [unknown, string]
  })
  shared.set(key, { at: Date.now(), answer })
  answer.catch(() => shared.get(key)?.answer === answer && shared.delete(key))
  return answer
}

export function polledAgeMs(key: string): number {
  const a = answered.get(key)
  return a && last.has(key) ? Date.now() - a.at : Infinity
}

export function polledLast<T>(key: string): T | undefined {
  return last.get(key) as T | undefined
}

export function polledAnswer<T>(key: string, load: () => Promise<T>, force = false): Promise<[T, string]> {
  return ask(key, load, force) as Promise<[T, string]>
}

export function usePolled<T>(key: string, load: () => Promise<T>, everyMs: number | ((value: T | null) => number), contentWaitsForIt = true): Polled<T> {
  const [state, setState] = useState<{ key: string; value: T | null }>(() => ({ key, value: (last.get(key) as T | undefined) ?? null }))
  const [error, setErrorState] = useState<string | null>(null)
  const setError = useSettledError(setErrorState)
  const loadRef = useRef(load)
  loadRef.current = load
  const seen = useRef(versions.get(key))
  let current = state
  if (state.key !== key) {
    current = { key, value: (last.get(key) as T | undefined) ?? null }
    seen.current = versions.get(key)
    setState(current)
  }
  const value = current.value
  const alive = useRef(true)
  const run = useCallback(
    (force: boolean) =>
      ask(key, loadRef.current, force).then(
        ([v, version]) => {
          setError(null)
          if (alive.current && version !== seen.current) {
            seen.current = version
            journalContent(key)
            startTransition(() => setState({ key, value: v as T }))
          }
        },
        (e) => {
          if (alive.current) setError(e instanceof Error ? e.message : String(e))
        }
      ),
    [key]
  )
  const reload = useCallback(() => run(true), [run])
  const interval = typeof everyMs === 'function' ? everyMs(value) : everyMs
  const awaiting = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (last.has(key) || !contentWaitsForIt) return
    const release = journalAwait(key)
    awaiting.current = release
    return () => {
      release()
      awaiting.current = null
    }
  }, [key])
  if (error) awaiting.current?.()
  useEffect(() => {
    if (!restoring) return
    const show = () => {
      if (!alive.current || seen.current !== undefined || !last.has(key)) return
      journalContent(key)
      setState((s) => (s.key === key && s.value === null ? { key, value: last.get(key) as T } : s))
    }
    onRestored.add(show)
    return () => void onRestored.delete(show)
  }, [key])
  useEffect(() => {
    alive.current = true
    const begun = startPolling(key, () => void run(false))
    const stop = everyPolled(key, interval, () => void run(false))
    return () => {
      alive.current = false
      begun()
      stop()
    }
  }, [run, interval])
  return { value, error, loaded: last.has(key), reload }
}

function useSettledError(set: (e: string | null) => void): (e: string | null) => void {
  const shown = useRef<string | null>(null)
  return useCallback((e: string | null) => {
    if (shown.current === e) return
    shown.current = e
    set(e)
  }, [set])
}

export interface PolledPick<S> {
  value: S
  error: string | null
  reload: () => Promise<void>
  repick: () => void
}

export function usePolledPick<T, S>(
  key: string,
  load: () => Promise<T>,
  everyMs: number | ((value: T | null) => number),
  pick: (value: T | null) => S,
  pickKey = '',
  paint?: (value: T | null) => void
): PolledPick<S> {
  const id = `${key}\u0000${pickKey}`
  const pickRef = useRef(pick)
  pickRef.current = pick
  const paintRef = useRef(paint)
  paintRef.current = paint
  useLayoutEffect(() => paintRef.current?.(raw.current))
  const everyRef = useRef(everyMs)
  everyRef.current = everyMs
  const raw = useRef<T | null>(null)
  const picked = (v: T | null) => {
    const value = pickRef.current(v)
    return { id, value, json: JSON.stringify(value) ?? '' }
  }
  const msFor = (v: T | null) => (typeof everyRef.current === 'function' ? everyRef.current(v) : everyRef.current)
  const [state, setState] = useState(() => picked((raw.current = (last.get(key) as T | undefined) ?? null)))
  const shown = useRef(state)
  const [interval, setEvery] = useState(() => msFor(raw.current))
  const [error, setErrorState] = useState<string | null>(null)
  const setError = useSettledError(setErrorState)
  const loadRef = useRef(load)
  loadRef.current = load
  const seen = useRef(versions.get(key))
  let current = state
  if (state.id !== id) {
    raw.current = (last.get(key) as T | undefined) ?? null
    seen.current = versions.get(key)
    current = shown.current = picked(raw.current)
    setState(current)
  }
  const alive = useRef(true)
  const show = useCallback(() => {
    setEvery(msFor(raw.current))
    paintRef.current?.(raw.current)
    const next = picked(raw.current)
    if (next.json === shown.current.json && next.id === shown.current.id) return
    shown.current = next
    startTransition(() => setState(next))
  }, [id])
  const run = useCallback(
    (force: boolean) =>
      ask(key, loadRef.current, force).then(
        ([v, version]) => {
          setError(null)
          if (alive.current && version !== seen.current) {
            seen.current = version
            raw.current = v as T
            journalContent(key)
            show()
          }
        },
        (e) => {
          if (alive.current) setError(e instanceof Error ? e.message : String(e))
        }
      ),
    [key, show]
  )
  const reload = useCallback(() => run(true), [run])
  useEffect(() => {
    if (last.has(key)) return
    return journalAwait(key)
  }, [key])
  useEffect(() => {
    if (!restoring) return
    const restored = () => {
      if (!alive.current || seen.current !== undefined || !last.has(key) || raw.current !== null) return
      raw.current = last.get(key) as T
      journalContent(key)
      show()
    }
    onRestored.add(restored)
    return () => void onRestored.delete(restored)
  }, [key, show])
  useEffect(() => {
    alive.current = true
    const begun = startPolling(key, () => void run(false))
    const stop = everyPolled(key, interval, () => void run(false))
    return () => {
      alive.current = false
      begun()
      stop()
    }
  }, [run, interval])
  return { value: current.value, error, reload, repick: show }
}

const inFlight = new Map<string, Promise<unknown>>()
countMemory('polled', () => ({ last, versions, answered, sizes, shared, inFlight }))

export function seedPolled<T>(key: string, value: T): void {
  if (!last.has(key)) last.set(key, value)
}

export function prefetch<T>(key: string, load: () => Promise<T>): void {
  if (last.has(key) || inFlight.has(key)) return
  const p = load().then(
    (v) => {
      last.set(key, v)
      versions.delete(key)
    },
    () => undefined
  )
  inFlight.set(key, p)
  void p.finally(() => inFlight.delete(key))
}

export function warm<T>(key: string, load: () => Promise<T>): Promise<T | undefined> {
  if (inFlight.has(key)) return inFlight.get(key) as Promise<T | undefined>
  const p = load().then(
    (v) => {
      last.set(key, v)
      versions.delete(key)
      return v
    },
    () => undefined
  )
  inFlight.set(key, p)
  void p.finally(() => inFlight.delete(key))
  return p
}
