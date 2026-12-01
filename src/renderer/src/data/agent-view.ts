import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { keepView, keptChat, keptView, markViewHash, newerView, olderView, viewHash } from '@/data/chat-views'
import { callIfChanged, idleGate } from '@/data/polled'
import { sharedFetch, useShared, type SharedFetch } from '@/data/shared-fetch'
import { FIRST_ITEMS, firstItems } from '@/data/first-items'
import { journalMark, journalPoll, journalTranscript } from '@/data/journal'
import { everyVisible } from '@/data/visible'
import { statusFits } from '@/data/view-fit'
import { pendingChat } from '@/data/preload'
import { SHOWN_ITEMS } from '@/data/transcript'
import type { AgentView } from '../../../shared/agent'

const POLL_MS = 1500
const WORKING_POLL_MS = 600
const SENDING_POLL_MS = 200
const SENDING_WINDOW_MS = 5000

export const OFFLINE_NOTICE_S = 15

const FULL_VIEW_AFTER_REST_MS = 500
const LEFT = new Error('left')

export type Offline = { since: number; reason: string } | null

const CENTRE_KEY = 'neurath.centre'
const keptCentre = (): string | null => {
  try {
    return sessionStorage.getItem(CENTRE_KEY)
  } catch {
    return null
  }
}
let centre: string | null = keptCentre()
const centreListeners = new Set<() => void>()
const setCentre = (id: string | null) => {
  if (id === centre) return
  centre = id
  try {
    if (id) sessionStorage.setItem(CENTRE_KEY, id)
    else sessionStorage.removeItem(CENTRE_KEY)
  } catch {
  }
  centreListeners.forEach((l) => l())
}

export const currentCentre = () => centre

export function useCentre(): string | null {
  return useSyncExternalStore((l) => {
    centreListeners.add(l)
    return () => void centreListeners.delete(l)
  }, currentCentre)
}

const viewKey = (limit: number, fixed?: string, span?: number) => `${limit}:${span ?? ''}:${fixed ?? centre ?? ''}`

const toTheMinute = (at: string | undefined) => (at ? Math.floor(Date.parse(at) / 60_000) : null)
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = a.length - 1; i >= 0; i--) if (!same(a[i], b[i])) return false
    return true
  }
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  for (const k in x) if (!same(x[k], y[k])) return false
  for (const k in y) if (!(k in x) && y[k] !== undefined) return false
  return true
}
const usageToTheMinute = (u: AgentView['usage']) => u && { ...u, limits: u.limits && { ...u.limits, seenAt: toTheMinute(u.limits.seenAt) } }
const onlyOutputTimeMoved = (prev: AgentView, next: AgentView) => {
  if (prev === next) return true
  const { status: ps, usage: pu, ...pr } = prev
  const { status: ns, usage: nu, ...nr } = next
  return same({ ...ps, lastOutputAt: null }, { ...ns, lastOutputAt: null }) && same(usageToTheMinute(pu), usageToTheMinute(nu)) && same(pr, nr)
}

export function useAgentView(limit: number, fixed?: string, span?: number): [AgentView | null, (v: AgentView['status']) => void, () => void, Offline, (opened: AgentView['status'], fresh?: boolean) => void] {
  const [view, setViewState] = useState<AgentView | null>(() => keptView(fixed)?.view ?? null)
  const shownView = useRef(view)
  const setView = useCallback(
    (next: AgentView | null | ((prev: AgentView | null) => AgentView | null)) =>
      setViewState((prev) => {
        const v = typeof next === 'function' ? next(prev) : next
        keepView(fixed, limit, v)
        shownView.current = v
        return v
      }),
    [limit, fixed]
  )
  const inFlight = useRef(new Set<string>()).current
  const expected = useRef<string | null>(null)
  const [offline, setOffline] = useState<Offline>(null)
  const load = useRef<() => void>(() => undefined)
  const statusSeq = useRef(0)
  const running = view?.status.running === true
  const since = Date.parse(view?.status.runningSince ?? '')
  const sending = !!view?.status.working && !view.items.some((i) => i.time && Date.parse(i.time) >= since)
  useEffect(() => {
    let alive = true
    load.current = () => {
      const asked = fixed ?? centre
      const key = viewKey(limit, fixed, span)
      const seq = statusSeq.current
      const shown = shownView.current
      const cold = !!asked && limit > FIRST_ITEMS && !keptChat(asked) && (!shown || shown.status.sessionId !== asked || !shown.items.length)
      let full = false
      if (cold)
        void firstItems(
          asked,
          () => alive && !full && (!!fixed || centre === asked),
          (v) => setView((prev) => (prev?.status.sessionId === asked && prev.items.length && !prev.partial ? prev : v))
        )
      if (inFlight.has(key)) return Promise.resolve()
      inFlight.add(key)
      const stillAsked = () => alive && (!!fixed || centre === asked)
      const warming = asked && limit === SHOWN_ITEMS ? pendingChat(asked) : null
      const rest = warming ? warming.catch(() => undefined) : cold ? new Promise<void>((r) => setTimeout(r, FULL_VIEW_AFTER_REST_MS)) : Promise.resolve()
      let started = 0
      let hashed: ReturnType<typeof viewHash>
      let base: AgentView | null = null
      return rest
        .then(() => {
          if (!stillAsked()) throw LEFT
          const kept = warming && asked ? keptChat(asked) : null
          if (kept && !kept.view.partial && kept.view.status.sessionId === asked) {
            full = true
            expected.current = null
            setView((prev) => (prev && prev.status.sessionId === asked && !prev.partial && !newerView(kept.view, prev) ? prev : kept.view))
            throw LEFT
          }
          started = performance.now()
          base = shownView.current
          hashed = base && base.status.sessionId === asked && !base.partial ? viewHash(base) : undefined
          return callIfChanged<AgentView>('agent.view', span && limit > SHOWN_ITEMS ? [limit, asked, true, span] : [limit, asked, true], hashed?.hash ?? null)
        })
        .finally(() => inFlight.delete(key))
        .then(
        ({ hash, bytes, value: v }) => {
          full = true
          journalTranscript(asked, 'agent.view', started, performance.now() - started, bytes ?? 0)
          if (cold) journalPoll(`agent.view:${limit}:${asked}`, performance.now() - started, bytes ?? 0)
          if (!alive) return
          if (!v) {
            setOffline(null)
            const same = hashed
            if (same && hash === same.hash && seq === statusSeq.current)
              setView((prev) => {
                if (!prev || prev !== base || prev.status === same.base.status) return prev
                const next = { ...prev, status: same.base.status }
                markViewHash(next, same.hash, same.base)
                return next
              })
            return
          }
          const leftSince = !fixed && centre !== null && centre !== asked
          if (leftSince) return
          if (expected.current && v.status.sessionId !== expected.current) return
          expected.current = null
          if (!fixed && !centre) setCentre(v.status.sessionId)
          setOffline(null)
          const hashable = !!hash && !v.snapshot && !v.old && !!asked && seq === statusSeq.current
          if (hashable) markViewHash(v, hash!)
          setView((prev) => {
            if (prev && olderView(v, prev)) return v.old || v.snapshot ? prev : { ...prev, status: v.status, usage: v.usage }
            if (v.old && prev?.status.sessionId === v.status.sessionId && !prev.partial && !newerView(v, prev)) return prev
            const read = v.snapshot && prev?.status.sessionId === v.status.sessionId && prev.items.length && !prev.partial ? { ...prev, status: v.status, usage: v.usage } : v
            const next = seq !== statusSeq.current && prev?.status.sessionId === read.status.sessionId ? { ...read, status: prev.status } : read
            if (prev && onlyOutputTimeMoved(prev, next)) {
              prev.status.lastOutputAt = next.status.lastOutputAt
              if (prev.usage?.limits && next.usage?.limits) prev.usage.limits.seenAt = next.usage.limits.seenAt
              if (hashable && next === v) markViewHash(prev, hash!, v)
              return prev
            }
            return next
          })
        },
        (e: Error) => e !== LEFT && alive && setOffline((o) => o ?? { since: Date.now(), reason: e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
      )
    }
    const off = window.neurath.backend.onStatus((s) => alive && s === 'restarting' && setOffline((o) => o ?? { since: Date.now(), reason: 'Neurath’s backend is restarting' }))
    load.current()
    const tick = idleGate(() => shownView.current?.status.sessionId ?? fixed ?? null, true, () => load.current())
    let stop = everyVisible(tick, sending ? SENDING_POLL_MS : running ? WORKING_POLL_MS : POLL_MS)
    const slow = sending
      ? setTimeout(() => {
          stop()
          stop = everyVisible(tick, WORKING_POLL_MS)
        }, SENDING_WINDOW_MS)
      : undefined
    return () => {
      alive = false
      stop()
      clearTimeout(slow)
      off()
    }
  }, [running, sending, limit, fixed, span])
  const setStatus = (status: AgentView['status']) => {
    const shown = shownView.current?.status.sessionId ?? null
    if (!statusFits(shown, status.sessionId)) {
      journalMark({ t: Date.now(), k: 'h', a: 'status-refused', ch: status.sessionId ?? undefined, m: `Refused chat ${status.sessionId}'s status over chat ${shown}'s history (${fixed ? 'side pane' : 'main pane'})` } as never)
      console.warn('[agent-view] refused a status for another chat', shown, '←', status.sessionId)
      load.current()
      return
    }
    statusSeq.current++
    setView((v) => (v ? { ...v, status } : { status, items: [], omitted: 0, usage: { model: null, context: null, limits: null } }))
  }
  const clear = (opened: AgentView['status'], fresh = false) => {
    expected.current = opened.sessionId
    if (!fixed) setCentre(opened.sessionId)
    const kept = opened.sessionId ? keptChat(opened.sessionId) : null
    if (fresh && !kept) {
      expected.current = null
      return setView({ status: opened, items: [], omitted: 0, usage: { model: null, context: null, limits: null } })
    }
    const shown = kept ? { ...kept.view, status: opened } : null
    const was = kept && viewHash(kept.view)
    if (shown && was && kept.limit === limit) markViewHash(shown, was.hash, was.base)
    setView(shown)
    load.current()
  }
  return [view, setStatus, () => load.current(), offline, clear]
}

const chatOptions = new Map<string, SharedFetch<unknown>>()
const optionsFor = (method: string): SharedFetch<unknown> => {
  let shared = chatOptions.get(method)
  if (!shared) chatOptions.set(method, (shared = sharedFetch((chat) => window.neurath.call(method, chat))))
  return shared
}

export function useChatOptions<T>(chat: string | null, method: string): [T | null, (v: T) => void] {
  const shared = optionsFor(method) as SharedFetch<T>
  const slot = useShared(shared, chat)
  return [slot?.value ?? null, (value) => chat && shared.set(chat, value)]
}

export function useWide(px: number): boolean {
  const query = `(min-width: ${px}px)`
  const [wide, setWide] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const m = window.matchMedia(query)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [query])
  return wide
}
