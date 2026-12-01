import type { HistoryCaller } from './history'

export type CallSource = 'main' | 'float' | 'phone' | 'browser' | 'headless' | 'relay' | 'agent'

export function callSource(caller?: HistoryCaller): CallSource {
  if (caller?.agent) return 'agent'
  if (caller?.window) return caller.window
  const c = caller?.client
  return c && c !== 'window' ? c : 'main'
}

export type SourceCounts = Record<string, Record<string, number>>

export function countSource(counts: SourceCounts, source: CallSource, method: string): SourceCounts {
  const of = counts[source] ?? {}
  return { ...counts, [source]: { ...of, [method]: (of[method] ?? 0) + 1 } }
}

export function busiestPerSource(counts: SourceCounts, perSource = 8): SourceCounts {
  return Object.fromEntries(Object.entries(counts).map(([s, m]) => [s, Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, perSource))]))
}

export type CallTimes = Record<string, [number, number, number]>

export function addCallTimes(into: CallTimes, more: CallTimes): CallTimes {
  const out: CallTimes = { ...into }
  for (const [m, [n, t, mx]] of Object.entries(more)) {
    const b = out[m] ?? [0, 0, 0]
    out[m] = [b[0] + n, b[1] + t, Math.max(b[2], mx)]
  }
  return out
}

export function addSources(into: SourceCounts, more: SourceCounts): SourceCounts {
  const out: SourceCounts = { ...into }
  for (const [s, m] of Object.entries(more)) {
    const of = { ...(out[s] ?? {}) }
    for (const [k, n] of Object.entries(m)) of[k] = (of[k] ?? 0) + n
    out[s] = of
  }
  return out
}
