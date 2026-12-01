import { mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { JOURNAL_DIR, dayOf, readDay } from './journal'

const GAP_MS = 10 * 60_000
const DAYS = 8

export interface SleepWindow {
  from: string
  to: string
  ms: number
}

type Span = [number, number]

let cache: { key: string; spans: Span[] } | null = null

export function sleepSpans(now = Date.now(), dir = JOURNAL_DIR): Span[] {
  const days = Array.from({ length: DAYS }, (_, i) => dayOf(now - (DAYS - 1 - i) * 86_400_000))
  const key = days.map((d) => {
    try {
      return statSync(join(dir, `${d}.jsonl`)).size
    } catch {
      return 0
    }
  }).join(',')
  if (cache?.key === key) return cache.spans
  const ts = days.flatMap((d) => readDay(d, dir).map((e) => e.t)).filter((t) => Number.isFinite(t)).sort((a, b) => a - b)
  const spans: Span[] = []
  for (let i = 1; i < ts.length; i++) {
    if (ts[i] - ts[i - 1] >= GAP_MS) spans.push([ts[i - 1], ts[i]])
  }
  cache = { key, spans }
  return spans
}

export const sleepWindows = (spans: Span[]): SleepWindow[] => spans.map(([a, b]) => ({ from: new Date(a).toISOString(), to: new Date(b).toISOString(), ms: b - a }))

export function writeSleep(file: string, spans: Span[]): void {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(`${file}.tmp`, JSON.stringify({ at: new Date().toISOString(), gapMs: GAP_MS, windows: sleepWindows(spans) }, null, 2))
  renameSync(`${file}.tmp`, file)
}

export function asleepWithin(from: number, to: number, spans: Span[]): number {
  let ms = 0
  for (const [a, b] of spans) ms += Math.max(0, Math.min(to, b) - Math.max(from, a))
  return ms
}

export const awakeMs = (from: number, to: number, spans: Span[]): number => Math.max(0, to - from - asleepWithin(from, to, spans))
