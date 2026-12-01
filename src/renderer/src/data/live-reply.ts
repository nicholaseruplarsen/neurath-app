import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { LiveReply } from '../../../shared/agent'
import { untimedCall } from './journal'
import { everyVisible } from './visible'

const WAIT_MS = 5000
const OLD_POLL_MS = 200
const LEFTOVER_MS = 15_000
export const HAND_OFF_MS = 6000

export function useLiveHandOff(store: LiveStore, running: boolean, items: unknown, landed: (text: string) => boolean): void {
  const whileRunning = useRef<unknown>(null)
  const stoppedAt = useRef(0)
  store.landed = landed
  useLayoutEffect(() => {
    if (running) {
      whileRunning.current = items
      stoppedAt.current = 0
      return settleLive(store)
    }
    stoppedAt.current ||= Date.now()
    const r = store.get()
    if (!r || items === whileRunning.current) return
    if (!r.text || landed(r.text) || Date.now() - stoppedAt.current > HAND_OFF_MS) {
      store.waiting = null
      store.set(null)
    }
  }, [store, running, items])
}

export function settleLive(store: LiveStore): void {
  const w = store.waiting
  const r = store.get()
  if (!w || (r?.text && !store.landed(r.text) && Date.now() - w.since < HAND_OFF_MS)) return
  store.waiting = null
  store.set(w.next)
}

export interface LiveStore {
  get(): LiveReply | null
  set(v: LiveReply | null): void
  subscribe(fn: () => void): () => void
  landed: (text: string) => boolean
  waiting: { next: LiveReply | null; since: number } | null
}

export function createLiveStore(): LiveStore {
  let value: LiveReply | null = null
  const fns = new Set<() => void>()
  return {
    get: () => value,
    set(v) {
      if (v === value) return
      value = v
      for (const f of fns) f()
    },
    subscribe(fn) {
      fns.add(fn)
      return () => fns.delete(fn)
    },
    landed: () => true,
    waiting: null
  }
}

export const LiveStoreContext = createContext<LiveStore | null>(null)

let pushed: boolean | null = null

const settledOf = (r: LiveReply | null) => (r?.tools ?? []).filter((t) => t.status !== 'pending').length

export function useLiveFeed(store: LiveStore, running: boolean, reload: () => void, target: () => string | null | undefined, key: string | undefined): void {
  useEffect(() => {
    if (!running) {
      if (!store.get()) return
      reload()
      const t = setTimeout(() => store.set(null), LEFTOVER_MS)
      return () => {
        clearTimeout(t)
        store.waiting = null
        store.set(null)
      }
    }
    let alive = true
    let hash: string | null = null
    let handOff: ReturnType<typeof setTimeout> | undefined
    const take = (next: LiveReply | null) => {
      if (store.waiting) {
        store.waiting.next = next
        return settleLive(store)
      }
      const prev = store.get()
      const drops = !!prev && (!next || !next.text.startsWith(prev.text))
      if (prev && (drops || settledOf(next) > settledOf(prev) || (next?.tools.length ?? 0) > prev.tools.length)) reload()
      if (prev && drops && prev.text && !store.landed(prev.text)) {
        store.waiting = { next, since: Date.now() }
        clearTimeout(handOff)
        handOff = setTimeout(() => settleLive(store), HAND_OFF_MS + 50)
        return
      }
      if (prev && next && JSON.stringify(prev) === JSON.stringify(next)) return
      store.set(next)
    }
    let stopPoll: (() => void) | null = null
    const poll = () => {
      stopPoll = everyVisible(() => {
        window.neurath.call<LiveReply | null>('agent.live', target()).then((next) => alive && take(next), () => undefined)
      }, OLD_POLL_MS)
    }
    let later: (() => void) | null = null
    const after = (ms: number) => {
      const stop = everyVisible(() => {
        stop()
        later = null
        ask()
      }, ms)
      later = stop
    }
    const ask = () => {
      if (!alive) return
      untimedCall<{ hash: string; value?: LiveReply | null }>('agent.liveWait', target(), hash, WAIT_MS).then(
        (a) => {
          pushed = true
          if (!alive) return
          if (a && 'value' in a) take(a.value ?? null)
          hash = a?.hash ?? null
          if (document.hidden) after(250)
          else ask()
        },
        (e: Error) => {
          if (!alive) return
          if (/unknown backend method/.test(e.message)) {
            pushed = false
            return poll()
          }
          after(1000)
        }
      )
    }
    if (pushed === false) poll()
    else ask()
    return () => {
      alive = false
      clearTimeout(handOff)
      later?.()
      stopPoll?.()
    }
  }, [running, key])
}

export interface LiveShape {
  reply: LiveReply | null
  text: boolean
}

export function useLiveShape(store: LiveStore, caughtUp: (text: string) => boolean): LiveShape {
  const sig = useSyncExternalStore(store.subscribe, () => {
    const r = store.get()
    if (!r) return ''
    return JSON.stringify([r.tools, r.textAfter, !!r.text && !caughtUp(r.text) && !(store.waiting && store.landed(r.text))])
  })
  return useMemo(() => {
    const r = store.get()
    return sig && r ? { reply: { ...r, text: '' }, text: (JSON.parse(sig) as unknown[])[2] === true } : { reply: null, text: false }
  }, [sig])
}

export function useLiveText(): string {
  const store = useContext(LiveStoreContext)
  const text = useSyncExternalStore(store?.subscribe ?? noSubscribe, () => store?.get()?.text ?? '')
  return text
}

const noSubscribe = () => () => undefined
