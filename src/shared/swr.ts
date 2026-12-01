export interface Kept<T> {
  at: number
  value: T
}

export type SwrStep = 'fresh' | 'stale' | 'miss'

export const swrStep = <T>(kept: Kept<T> | undefined, now: number, freshMs: number): SwrStep => (!kept ? 'miss' : now - kept.at < freshMs ? 'fresh' : 'stale')

export function keepNewest<K, V>(m: Map<K, V>, max: number): void {
  while (m.size > max) m.delete(m.keys().next().value as K)
}

export function swrCache<T>(freshMs: number, max = 100, clock: () => number = Date.now) {
  const kept = new Map<string, Kept<T>>()
  const flights = new Map<string, Promise<T>>()
  const refresh = (key: string, load: () => Promise<T>): Promise<T> => {
    const had = flights.get(key)
    if (had) return had
    const p = load().then(
      (value) => {
        kept.delete(key)
        kept.set(key, { at: clock(), value })
        keepNewest(kept, max)
        return value
      },
      (e) => {
        throw e
      }
    )
    const flight = p.finally(() => flights.delete(key))
    flights.set(key, flight)
    flight.catch(() => undefined)
    return flight
  }
  return {
    get(key: string, load: () => Promise<T>): Promise<T> {
      const k = kept.get(key)
      const step = swrStep(k, clock(), freshMs)
      if (step === 'miss') return refresh(key, load)
      if (step === 'stale') void refresh(key, load).catch(() => undefined)
      return Promise.resolve(k!.value)
    }
  }
}
