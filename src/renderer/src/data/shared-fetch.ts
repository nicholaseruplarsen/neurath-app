import { useEffect, useSyncExternalStore } from 'react'
import { replaced, settled, started, wants, type Slot } from '@/data/shared-slots'

let epoch = 1
const all = new Set<SharedFetch<unknown>>()

export type SharedFetch<V> = {
  get: (key: string) => Slot<V> | undefined
  set: (key: string, value: V) => void
  watch: (key: string) => () => void
  subscribe: (fn: () => void) => () => void
  refresh: () => void
}

export function sharedFetch<V>(fetch: (key: string) => Promise<V>): SharedFetch<V> {
  const slots = new Map<string, Slot<V>>()
  const watchers = new Map<string, number>()
  const listeners = new Set<() => void>()
  const put = (key: string, slot: Slot<V>) => {
    if (slots.get(key) === slot) return
    slots.set(key, slot)
    for (const fn of listeners) fn()
  }
  const ensure = (key: string) => {
    const slot = slots.get(key)
    if (!wants(slot, epoch)) return
    const now = started(slot, epoch)
    put(key, now)
    fetch(key).then(
      (value) => put(key, settled(slots.get(key) ?? now, { value })),
      (e: Error) => put(key, settled(slots.get(key) ?? now, { error: e?.message ?? String(e) }))
    )
  }
  const shared: SharedFetch<V> = {
    get: (key) => slots.get(key),
    set: (key, value) => put(key, replaced(slots.get(key), value, epoch)),
    watch: (key) => {
      watchers.set(key, (watchers.get(key) ?? 0) + 1)
      ensure(key)
      return () => {
        const n = (watchers.get(key) ?? 1) - 1
        if (n > 0) watchers.set(key, n)
        else watchers.delete(key)
      }
    },
    subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    refresh: () => watchers.forEach((_, key) => ensure(key))
  }
  all.add(shared as SharedFetch<unknown>)
  return shared
}

function nextEpoch(): void {
  epoch++
  for (const shared of all) shared.refresh()
}

if (typeof window !== 'undefined') {
  window.addEventListener('focus', nextEpoch)
  window.neurath?.backend?.onStatus?.((s) => s === 'ready' && nextEpoch())
}

export function useShared<V>(shared: SharedFetch<V>, key: string | null): Slot<V> | null {
  const slot = useSyncExternalStore(shared.subscribe, () => (key === null ? undefined : shared.get(key)))
  useEffect(() => (key === null ? undefined : shared.watch(key)), [shared, key])
  return slot ?? null
}
