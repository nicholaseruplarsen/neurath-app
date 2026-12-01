import { useSyncExternalStore } from 'react'
import { usePolled } from './polled'
import { mergeTraces, type SendHop, type SendTrace, type SendTraceLine } from '../../../shared/send-trace'

export interface LatestSend {
  nonce: string
  chat: string
  at: number
  text: string
}

const KEPT_MS = 10 * 60_000
export const nonceOfQueued = (id: string): string | null => /^(?:sending|held)-(.+)$/.exec(id)?.[1] ?? null
type Kept = { latest: Map<string, LatestSend>; own: Map<string, SendTraceLine[]> }
const kept: Kept = ((globalThis as { __sendTraceState?: Kept }).__sendTraceState ??= { latest: new Map<string, LatestSend>(), own: new Map<string, SendTraceLine[]>() })
const latest: Map<string, LatestSend> = kept.latest
const subs = new Set<() => void>()
const changed = () => subs.forEach((f) => f())

const own: Map<string, SendTraceLine[]> = kept.own

export function markHop(nonce: string, chat: string, k: SendHop, at = Date.now(), extra?: { note?: string; text?: string }): void {
  const lines = own.get(nonce) ?? []
  if (!own.has(nonce)) {
    own.set(nonce, lines)
    if (own.size > 20) own.delete(own.keys().next().value!)
  }
  if (!lines.some((l) => l.k === k)) lines.push({ n: nonce, ch: chat, k, at: Math.round(at), w: 'window', ...extra })
  changed()
  void window.neurath.call('sendTrace.mark', nonce, chat, k, Math.round(at), extra).catch(() => undefined)
}

const withOwn = (nonce: string, t: SendTrace | null): SendTrace | null => {
  const lines = own.get(nonce)
  if (!lines?.length) return t
  const fromBackend: SendTraceLine[] = (t?.hops ?? []).map((h) => ({ n: nonce, ch: t!.chat, k: h.k, at: h.at, w: h.w, ...(h.note ? { note: h.note } : {}) }))
  const merged = mergeTraces([...lines, ...fromBackend])[0] ?? null
  return merged && t ? { ...merged, home: t.home ?? merged.home, text: t.text ?? merged.text, skew: t.skew } : merged
}

export function startTrace(chat: string, nonce: string, at: number, text: string): void {
  latest.set(chat, { nonce, chat, at, text })
  markHop(nonce, chat, 'enter', at, { text: text.slice(0, 60) })
  changed()
}

export function movedTrace(nonce: string, from: string, to: string): void {
  const l = latest.get(from)
  if (!l || l.nonce !== nonce) return
  latest.delete(from)
  latest.set(to, { ...l, chat: to })
  changed()
}

export function useLatestSend(chat: string | null): LatestSend | null {
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => void subs.delete(f)
    },
    () => {
      const l = chat ? latest.get(chat) : undefined
      return l && Date.now() - l.at < KEPT_MS ? l : null
    }
  )
}

export const traceDone = (t: SendTrace | null): boolean => !!t && t.hops.some((h) => h.k === 'reply' || h.k === 'token')

export function useSendTrace(nonce: string | null): SendTrace | null {
  const { value } = usePolled<SendTrace | null>(`sendTrace.get:${nonce ?? ''}`, () => (nonce ? window.neurath.call<SendTrace | null>('sendTrace.get', nonce) : Promise.resolve(null)), (t) => (!nonce ? 600_000 : traceDone(t) && t!.hops.some((h) => h.k === 'reply') ? 600_000 : 400), false)
  useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => void subs.delete(f)
    },
    () => (nonce ? (own.get(nonce)?.length ?? 0) : 0)
  )
  if (!nonce) return null
  return withOwn(nonce, value && value.nonce === nonce ? value : null)
}
