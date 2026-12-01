import type { SpeedRange } from './speed'
import type { BashTop } from './bash-stats'

export interface Price {
  input: number
  output: number
  cacheRead: number
}

export const PRICES: [string, Price][] = [
  ['claude-fable-5-2', { input: 8, output: 40, cacheRead: 0.2 }],
  ['claude-mythos-5-2', { input: 8, output: 40, cacheRead: 0.2 }],
  ['claude-fable-5-1', { input: 10, output: 50, cacheRead: 1 }],
  ['claude-mythos-5-1', { input: 10, output: 50, cacheRead: 1 }],
  ['claude-fable-5', { input: 10, output: 50, cacheRead: 1 }],
  ['claude-opus-5-5', { input: 4, output: 20, cacheRead: 0.2 }],
  ['claude-opus-5', { input: 5, output: 25, cacheRead: 0.5 }],
  ['claude-opus-4', { input: 5, output: 25, cacheRead: 0.5 }],
  ['claude-sonnet-5-5', { input: 2, output: 10, cacheRead: 0.1 }],
  ['claude-sonnet-5', { input: 2, output: 10, cacheRead: 0.2 }],
  ['claude-sonnet-4', { input: 3, output: 15, cacheRead: 0.3 }],
  ['claude-haiku-5-5', { input: 0.1, output: 0.5, cacheRead: 0.01 }],
  ['claude-haiku-4', { input: 1, output: 5, cacheRead: 0.1 }]
]

export const priceOf = (model: string): Price | null => PRICES.find(([p]) => model.startsWith(p))?.[1] ?? null

export type TokenRow = [input: number, write5m: number, write1h: number, cacheRead: number, output: number, thinking: number, calls: number]
export const emptyRow = (): TokenRow => [0, 0, 0, 0, 0, 0, 0]

export function usdOf(model: string, r: TokenRow): number {
  const p = priceOf(model)
  if (!p) return 0
  return (r[0] * p.input + r[1] * p.input * 1.25 + r[2] * p.input * 2 + r[3] * p.cacheRead + r[4] * p.output) / 1e6
}

export interface TokenTotals {
  input: number
  cacheWrite: number
  cacheRead: number
  output: number
  thinking: number
  calls: number
}

export interface SpendRow {
  key: string
  name: string
  usd: number
  output: number
  turns: number
  sessions: number
  sessionId?: string
  model?: string | null
}

export interface StatsBucket {
  start: number
  usd: number
  input: number
  cacheWrite: number
  cacheRead: number
  output: number
  turns: number
  hitRate: number | null
}

export interface LimitWindow {
  used: number
  resetsAt: string | null
  projected: number | null
  perHour: number | null
}

export interface LongTurn {
  sessionId: string
  agent: string
  prompt: string
  startedAt: string
  ms: number
  usd: number
}

export interface StatsView {
  range: SpeedRange
  since: string
  stale?: boolean
  sessions: number
  agents: number
  tokens: TokenTotals
  hitRate: number | null
  buckets: StatsBucket[]
  cost: {
    usd: number
    subagentUsd: number
    byKind: { input: number; cacheWrite: number; cacheRead: number; output: number }
    unpricedTokens: number
    perHour: number
    perDay: number
    month: number
    byModel: SpendRow[]
    byAgent: SpendRow[]
    byGroup: SpendRow[]
    byTask: SpendRow[]
    chats: SpendRow[]
    perMerged: { merged: number; usd: number; output: number; lines: number | null } | null
  }
  limits: { session: LimitWindow | null; week: LimitWindow | null; seenAt: string } | null
  activity: {
    turns: number
    toolCalls: number
    byTool: { name: string; count: number }[]
    peakAtOnce: number
    avgAtOnce: number
    heat: number[][]
    longest: LongTurn[]
    compactions: number
    words: number
  }
  leaders: { name: string; output: number; turns: number; toolCalls: number; words: number; usd: number }[]
  bash?: BashTop & { devbox: number }
  real: {
    coord: { daySpent: number; dayCap: number; monthSpent: number; monthCap: number; at: string | null } | null
    rented: { name: string; gpu: string; vendor: string; perHour: number }[] | null
    rentedError: string | null
  }
}

const MIN = 60_000
const STEPS: Partial<Record<SpeedRange, [number, number]>> = { '1h': [5, 12], '4h': [15, 16], '24h': [60, 24] }
const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0)
const addDays = (t: number, n: number) => new Date(t).setDate(new Date(t).getDate() + n)
const monday = (t: number) => addDays(midnight(t), -((new Date(t).getDay() + 6) % 7))

export function bucketStarts(range: SpeedRange, since: number, now: number): number[] {
  const steps = STEPS[range]
  if (steps) {
    const [minutes, n] = steps
    const m = new Date(now).getMinutes()
    const last = new Date(now).setMinutes(m - (m % Math.min(minutes, 60)), 0, 0)
    return Array.from({ length: n }, (_, i) => last - (n - 1 - i) * minutes * MIN)
  }
  if (range === 'all') {
    const out: number[] = []
    for (let w = monday(Math.min(since, now)); w <= now; w = addDays(w, 7)) out.push(w)
    return out
  }
  return Array.from({ length: 7 }, (_, i) => addDays(midnight(now), i - 6))
}
