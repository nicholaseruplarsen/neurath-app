import type { AgentView } from '../../../shared/agent'
import { loadNotes, notesKey } from './agent-notes'
import { keepView, keptChat, markViewHash, viewHash } from './chat-views'
import { firstItems } from './first-items'
import { journalKeptOf, journalTranscript } from './journal'
import { backendPoll, polledAnswer, polledLast } from './polled'
import { SHOWN_ITEMS } from './transcript'

const FRESH_MS = 10_000
const asked = new Map<string, number>()
const pending = new Map<string, Promise<void>>()

export function pendingChat(id: string): Promise<void> | null {
  return pending.get(id) ?? null
}

export function preloadChat(id: string | null | undefined): Promise<void> | null {
  if (!id) return null
  const now = Date.now()
  if (now - (asked.get(id) ?? 0) < FRESH_MS) return null
  asked.set(id, now)
  if (asked.size > 200) asked.delete(asked.keys().next().value!)
  if (!keptChat(id)) void firstItems(id, () => !keptChat(id), (v) => keepView(id, SHOWN_ITEMS, v))
  const ask = () => {
    const kept = keptChat(id)
    const since = kept && kept.limit === SHOWN_ITEMS && !kept.view.partial ? viewHash(kept.view)?.hash : undefined
    return window.neurath.call<{ hash: string; value?: AgentView }>('poll.ifChanged', 'agent.view', [SHOWN_ITEMS, id, true], since).then((r) => {
      if (r.value && !r.value.snapshot && !r.value.old) markViewHash(r.value, r.hash)
      return r.value
    })
  }
  const p = ask().then(
    (v) => {
      if (v?.status.sessionId !== id) return
      if (v.snapshot) {
        if (!keptChat(id) || keptChat(id)?.view.partial) keepView(id, SHOWN_ITEMS, v)
        asked.delete(id)
      } else keepView(id, SHOWN_ITEMS, v)
    },
    () => void asked.delete(id)
  ).finally(() => pending.delete(id))
  pending.set(id, p)
  return p
}

function warmPolls(id: string, coordinator: boolean): void {
  const polls: [string, () => Promise<unknown>][] = [
    [`agent.outbox:${id}`, backendPoll('agent.outbox', id)],
    [`agent.context:${id}`, () => window.neurath.call('agent.context', id, false)],
    [`graph:claude-code:${id}`, backendPoll('graph.session', 'claude-code', id)],
    [notesKey(id), loadNotes(id)],
    [`agents.profile:${id}:3`, () => window.neurath.call('agents.profile', id, 3)]
  ]
  polls.push([`tickets.list:${id}`, backendPoll('tickets.list', id)])
  if (coordinator) polls.push([`coordinator.tasks:${id}`, backendPoll('coordinator.tasks', id, true)])
  for (const [key, load] of polls) void polledAnswer(key, load).catch(() => undefined)
}

const HOVER_MS = 80
const HOVER_IN_FLIGHT = 2
let hoverTimer: ReturnType<typeof setTimeout> | undefined
let hovered: string | null = null
let inFlight = 0

const prefetched = new Map<string, number>()

function hoverLoad(id: string): void {
  if (window.location.hash.startsWith('#/agent/')) return warmProfile(id)
  if (inFlight >= HOVER_IN_FLIGHT) return
  const was = !!keptChat(id)
  const p = preloadChat(id)
  if (!p) return
  inFlight++
  const role = keptChat(id)?.view.status.role
  if (role !== undefined || was) warmPolls(id, role === 'coordinator')
  void p.finally(() => {
    inFlight--
    const kept = keptChat(id)
    if (!was && kept) warmPolls(id, kept.view.status.role === 'coordinator')
    if (was || !kept) return
    prefetched.set(id, Date.now())
    if (prefetched.size > 50) prefetched.delete(prefetched.keys().next().value!)
  })
}

journalKeptOf((id) => (Date.now() - (prefetched.get(id) ?? 0) < 60_000 ? 'h' : keptChat(id) ? 'k' : 'n'))

export interface HoverPreload {
  onPointerEnter: () => void
  onPointerLeave: () => void
  onFocus: () => void
}

export function hoverPreload(id: string | null | undefined): HoverPreload {
  return {
    onPointerEnter: () => {
      if (!id || hovered === id) return
      clearTimeout(hoverTimer)
      hovered = id
      hoverTimer = setTimeout(() => {
        hoverTimer = undefined
        if (hovered === id) hoverLoad(id)
      }, HOVER_MS)
    },
    onPointerLeave: () => {
      if (hovered !== id) return
      clearTimeout(hoverTimer)
      hoverTimer = undefined
      hovered = null
    },
    onFocus: () => (window.location.hash.startsWith('#/agent/') ? warmProfile(id) : void preloadChat(id))
  }
}

export function warmProfile(id: string | null | undefined): void {
  if (!id) return
  const started = performance.now()
  void polledAnswer(`agents.profile:${id}:3`, () => window.neurath.call('agents.profile', id, 3)).then(
    ([v]) => journalTranscript(id, 'agents.profile', started, performance.now() - started, JSON.stringify(v ?? null).length),
    () => undefined
  )
}

export function preloadIdle(ids: string[], n = 3): () => void {
  const go = () => ids.slice(0, n).forEach((id) => void preloadChat(id))
  if (typeof requestIdleCallback === 'function') {
    const h = requestIdleCallback(go, { timeout: 2000 })
    return () => cancelIdleCallback(h)
  }
  const h = setTimeout(go, 500)
  return () => clearTimeout(h)
}

const WARM_ROWS = 12
export function warmVisibleProfiles(): () => void {
  let stopped = false
  const timer = window.setTimeout(() => {
    const rows = document.querySelectorAll<HTMLElement>('.ib-row[data-chat-open], .ib-chip[data-chat-open]')
    const ids = [...new Set([...rows].map((el) => el.dataset.chatOpen ?? ''))].filter((id) => id && polledLast(`agents.profile:${id}:3`) === undefined).slice(0, WARM_ROWS)
    const next = (): void => {
      const id = ids.shift()
      if (stopped || !id) return
      void polledAnswer(`agents.profile:${id}:3`, () => window.neurath.call('agents.profile', id, 3)).then(next, next)
    }
    next()
  }, 1500)
  return () => {
    stopped = true
    window.clearTimeout(timer)
  }
}
