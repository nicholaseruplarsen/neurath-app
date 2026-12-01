import type { LimitBurn, UsageWindow } from '../shared/agent'

export interface LimitReading {
  at: string
  session: UsageWindow | null
  week: UsageWindow | null
}

const HOUR = 3_600_000
const KEEP = 8 * 24 * HOUR

export function addReading(history: LimitReading[] | undefined, r: LimitReading): LimitReading[] {
  const h = (history ?? []).filter((x) => Date.parse(r.at) - Date.parse(x.at) < KEEP)
  const last = h[h.length - 1]
  const same = (a: UsageWindow | null, b: UsageWindow | null) => a?.utilization === b?.utilization && a?.resetsAt === b?.resetsAt
  if (last && same(last.session, r.session) && same(last.week, r.week) && Date.parse(r.at) - Date.parse(last.at) < HOUR / 2) return h
  return [...h, r]
}

function rate(history: LimitReading[], key: 'session' | 'week', now: number, span: number): number | null {
  const cur = history[history.length - 1]?.[key]
  if (!cur) return null
  const inPeriod = history.filter((x) => x[key] && x[key]!.resetsAt === cur.resetsAt)
  const latest = inPeriod[inPeriod.length - 1]
  const before = inPeriod.filter((x) => now - Date.parse(x.at) >= span).pop()
  const from = before ?? inPeriod[0]
  if (!from || (from === latest && !before)) return null
  const hours = before ? span / HOUR : (now - Date.parse(from.at)) / HOUR
  if (hours < span / HOUR / 4) return null
  return Math.max(0, (latest[key]!.utilization - from[key]!.utilization) * 100) / hours
}

export function limitBurn(history: LimitReading[] | undefined, key: 'session' | 'week', now = Date.now()): LimitBurn | null {
  if (!history?.length) return null
  const cur = history[history.length - 1][key]
  if (!cur) return null
  const perHour = rate(history, key, now, HOUR)
  const perDayRate = key === 'week' ? rate(history, key, now, 24 * HOUR) : null
  const since = history.find((x) => x[key]?.resetsAt === cur.resetsAt)?.at ?? null
  const basis = perDayRate ?? perHour
  let runsOutAt: string | null = null
  if (basis && basis > 0) {
    const t = now + ((100 - cur.utilization * 100) / basis) * HOUR
    if (!cur.resetsAt || t < Date.parse(cur.resetsAt)) runsOutAt = new Date(t).toISOString()
  }
  return { perHour, perDay: perDayRate === null ? null : perDayRate * 24, runsOutAt, projected: basis !== null, since }
}
