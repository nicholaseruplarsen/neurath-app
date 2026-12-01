export interface GridexUnit {
  id: string
  name: string
  rating?: Record<string, number>
}

export interface Band {
  low: number
  mid: number
  high: number
}

export interface FloorDay {
  date: string
  al: Band
  cu: Band
  proxy: string
}

export interface MarketPoint {
  date: string
  source?: string
  tender?: string
  item?: string
  price_native?: number | null
  price_norm: number
  price_norm_median?: number | null
  kva?: number | null
  source_url?: string | null
  native: boolean
  n_bids?: number | null
  flags?: string[]
}

export interface RatioPoint {
  date: string
  tender?: string
  item?: string
  native: boolean
  ratio_al: number | null
  ratio_cu: number | null
}

export interface RatioView {
  points: RatioPoint[]
  summary: { n_native?: number; median_ratio_al: number | null; median_ratio_cu: number | null }
}

export interface LeadTimePoint {
  date: string
  weeks: number
  weeks_low?: number | null
  weeks_high?: number | null
  source?: string
  source_url?: string | null
  kva?: number | null
  native?: boolean
  bidder?: string | null
  is_award?: boolean
  notes?: string | null
}

export interface LeadSummary {
  n: number
  latest_date: string | null
  latest_weeks: number | null
  n_12m: number
  median_weeks_12m: number | null
}

export interface LeadView {
  points: LeadTimePoint[]
  native: LeadSummary | null
  all: LeadSummary | null
}

export function leadView(raw: unknown): LeadView | null {
  if (raw == null) return null
  const body = raw as { points?: unknown; summary?: { bids_native?: LeadSummary; bids_all_kva?: LeadSummary } }
  const list = Array.isArray(raw) ? raw : Array.isArray(body.points) ? body.points : []
  const points = (list as LeadTimePoint[]).filter((p) => p && typeof p.date === 'string' && Number.isFinite(p.weeks)).sort((a, b) => a.date.localeCompare(b.date))
  return { points, native: body.summary?.bids_native ?? null, all: body.summary?.bids_all_kva ?? null }
}

export function leadTitle(p: LeadTimePoint): string {
  const range = p.weeks_low != null && p.weeks_high != null && p.weeks_low !== p.weeks_high ? ` (${p.weeks_low}–${p.weeks_high})` : ''
  return [
    `${p.weeks} weeks${range} · ${p.date} · ${p.source ?? 'quote'}${p.is_award ? ', award' : ''}`,
    [p.bidder, p.kva ? `${p.kva.toLocaleString('en-US')} kVA` : ''].filter(Boolean).join(' · '),
    p.notes ?? '',
    p.source_url ? 'Click to open the source' : 'No source link'
  ]
    .filter(Boolean)
    .join('\n')
}

export interface GridexHealth {
  status: string
  units?: Record<string, { status: string; last_build?: string; latest?: Record<string, string> }>
}

export type GridexPath = 'health' | 'units' | 'floor' | 'market' | 'ratio' | 'lead_time'
export const GRIDEX_PATHS: GridexPath[] = ['health', 'units', 'floor', 'market', 'ratio', 'lead_time']
export const UNIT_PATHS: GridexPath[] = ['floor', 'market', 'ratio', 'lead_time']
export const GRIDEX_TTL: Record<GridexPath, number> = { health: 30_000, units: 5 * 60_000, floor: 5 * 60_000, market: 5 * 60_000, ratio: 5 * 60_000, lead_time: 5 * 60_000 }

export type Metal = 'al' | 'cu'
export const METALS: Metal[] = ['al', 'cu']
export const METAL_LABEL: Record<Metal, string> = { al: 'Al', cu: 'Cu' }
export const METAL_NAME: Record<Metal, string> = { al: 'aluminium-wound', cu: 'copper-wound' }

export type Span = '1y' | '3y' | 'all'
export const SPANS: Span[] = ['1y', '3y', 'all']
export const SPAN_LABEL: Record<Span, string> = { '1y': '1Y', '3y': '3Y', all: 'All' }

export const validUnit = (u: string): boolean => /^[a-z0-9][a-z0-9_-]{0,63}$/.test(u)

export function gridexUrl(base: string, path: GridexPath, unit?: string | null): string {
  if (!GRIDEX_PATHS.includes(path)) throw new Error(`The Gridex API has no ${path} endpoint Neurath reads; it reads ${GRIDEX_PATHS.join(', ')}`)
  const root = base.replace(/\/+$/, '')
  if (!UNIT_PATHS.includes(path)) return `${root}/v1/${path}`
  if (!unit || !validUnit(unit)) throw new Error(`${path} needs a unit id like pad_mount_2500kva`)
  return `${root}/v1/units/${unit}/${path}`
}

const DAY = 86_400_000
export const dayOf = (date: string): number => Date.parse(`${date.slice(0, 10)}T00:00:00Z`)

export interface Headline {
  date: string
  floorMid: number
  ratio: number | null
  nNative: number
  implied: number | null
  proxy: string
}

export function headline(floor: FloorDay[], ratio: RatioView | null, metal: Metal): Headline | null {
  const last = floor[floor.length - 1]
  if (!last) return null
  const r = ratio ? (metal === 'al' ? ratio.summary.median_ratio_al : ratio.summary.median_ratio_cu) : null
  const nNative = ratio ? ratio.summary.n_native ?? ratio.points.filter((p) => p.native).length : 0
  const floorMid = last[metal].mid
  return { date: last.date, floorMid, ratio: r ?? null, nNative, implied: r != null ? floorMid * r : null, proxy: last.proxy }
}

export function floorChange(floor: FloorDay[], metal: Metal): number | null {
  if (floor.length < 2) return null
  const a = floor[0][metal].mid
  const b = floor[floor.length - 1][metal].mid
  return a ? b / a - 1 : null
}

export function spanFrom(span: Span, lastDate: string | null): number | null {
  if (span === 'all' || !lastDate) return null
  return dayOf(lastDate) - (span === '1y' ? 365 : 3 * 365) * DAY
}

export const inSpan = <T extends { date: string }>(rows: T[], from: number | null): T[] => (from === null ? rows : rows.filter((r) => dayOf(r.date) >= from))

export interface Frame {
  w: number
  h: number
  l: number
  r: number
  t: number
  b: number
}

export interface Tick {
  at: number
  label: string
}

export interface Scale {
  x: (t: number) => number
  y: (v: number) => number
  t0: number
  t1: number
  y0: number
  y1: number
  xTicks: Tick[]
  yTicks: Tick[]
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export const shortDate = (t: number): string => {
  const d = new Date(t)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

function niceStep(span: number, count: number): number {
  const raw = span / Math.max(1, count)
  const mag = 10 ** Math.floor(Math.log10(raw))
  const f = raw / mag
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag
}

function timeTicks(t0: number, t1: number): Tick[] {
  const years = (t1 - t0) / (365 * DAY)
  const out: Tick[] = []
  const start = new Date(t0)
  if (years > 2) {
    for (let y = start.getUTCFullYear() + 1; ; y++) {
      const t = Date.UTC(y, 0, 1)
      if (t > t1) break
      out.push({ at: t, label: String(y) })
    }
    return out
  }
  const every = years > 1 ? 3 : 2
  for (let m = start.getUTCMonth() + 1, y = start.getUTCFullYear(); ; m++) {
    const t = Date.UTC(y, m, 1)
    if (t > t1) break
    const d = new Date(t)
    if (d.getUTCMonth() % every === 0) out.push({ at: t, label: d.getUTCMonth() === 0 ? String(d.getUTCFullYear()) : MONTHS[d.getUTCMonth()] })
  }
  return out
}

export function scale(frame: Frame, t0: number, t1: number, v0: number, v1: number, yLabel: (v: number) => string, yCount = 4): Scale {
  const tSpan = Math.max(t1 - t0, DAY)
  const step = niceStep(Math.max(v1 - v0, 1e-9), yCount)
  const y0 = Math.floor(v0 / step) * step
  const y1 = Math.ceil(v1 / step) * step || step
  const x = (t: number) => frame.l + ((t - t0) / tSpan) * (frame.w - frame.l - frame.r)
  const y = (v: number) => frame.h - frame.b - ((v - y0) / (y1 - y0 || 1)) * (frame.h - frame.t - frame.b)
  const yTicks: Tick[] = []
  for (let v = y0; v <= y1 + step / 2; v += step) yTicks.push({ at: v, label: yLabel(v) })
  return { x, y, t0, t1: t0 + tSpan, y0, y1, xTicks: timeTicks(t0, t0 + tSpan), yTicks }
}

export interface BandDot {
  key: string
  x: number
  y: number
  point: MarketPoint
}

export interface BandLayout {
  scale: Scale
  area: string
  mid: string
  low: string
  high: string
  dots: BandDot[]
  days: { t: number; x: number; band: Band; date: string }[]
}

const f1 = (n: number) => n.toFixed(1)

export function layoutBand(floor: FloorDay[], market: MarketPoint[], metal: Metal, frame: Frame): BandLayout | null {
  if (!floor.length && !market.length) return null
  const ts = [...floor.map((d) => dayOf(d.date)), ...market.map((m) => dayOf(m.date))]
  const vs = [...floor.flatMap((d) => [d[metal].low, d[metal].high]), ...market.map((m) => m.price_norm)].filter((v) => Number.isFinite(v))
  const t0 = Math.min(...ts)
  const t1 = Math.max(...ts)
  const s = scale(frame, t0, t1, 0, Math.max(...vs) * 1.04, compactMoney)
  const days = floor.map((d) => ({ t: dayOf(d.date), x: s.x(dayOf(d.date)), band: d[metal], date: d.date }))
  const line = (pick: (b: Band) => number) => days.map((d, i) => `${i ? 'L' : 'M'}${f1(d.x)},${f1(s.y(pick(d.band)))}`).join('')
  const area = days.length ? `${line((b) => b.high)}${days.slice().reverse().map((d) => `L${f1(d.x)},${f1(s.y(d.band.low))}`).join('')}Z` : ''
  const dots = market
    .filter((m) => Number.isFinite(m.price_norm))
    .map((m, i) => ({ key: `${m.date}:${m.tender ?? ''}:${m.item ?? ''}:${i}`, x: s.x(dayOf(m.date)), y: s.y(m.price_norm), point: m }))
  return { scale: s, area, mid: line((b) => b.mid), low: line((b) => b.low), high: line((b) => b.high), dots, days }
}

export function nearestDay<T extends { x: number }>(days: T[], x: number): T | null {
  if (!days.length) return null
  let lo = 0
  let hi = days.length - 1
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1
    if (days[m].x < x) lo = m
    else hi = m
  }
  return Math.abs(days[lo].x - x) <= Math.abs(days[hi].x - x) ? days[lo] : days[hi]
}

export interface RatioDot {
  key: string
  x: number
  y: number
  value: number
  point: RatioPoint
}

export interface RatioLayout {
  scale: Scale
  dots: RatioDot[]
  median: number | null
  medianY: number | null
}

export function layoutRatio(view: RatioView, metal: Metal, frame: Frame, from: number | null): RatioLayout | null {
  const pts = view.points
    .map((p) => ({ p, v: metal === 'al' ? p.ratio_al : p.ratio_cu }))
    .filter((x): x is { p: RatioPoint; v: number } => x.v !== null && Number.isFinite(x.v) && (from === null || dayOf(x.p.date) >= from))
  if (!pts.length) return null
  const median = metal === 'al' ? view.summary.median_ratio_al : view.summary.median_ratio_cu
  const ts = pts.map((x) => dayOf(x.p.date))
  const vs = [...pts.map((x) => x.v), ...(median != null ? [median] : [])]
  const s = scale(frame, Math.min(...ts), Math.max(...ts), 0, Math.max(...vs) * 1.08, (v) => `${trim(v)}×`, 3)
  return {
    scale: s,
    dots: pts.map((x, i) => ({ key: `${x.p.date}:${x.p.tender ?? ''}:${x.p.item ?? ''}:${i}`, x: s.x(dayOf(x.p.date)), y: s.y(x.v), value: x.v, point: x.p })),
    median: median ?? null,
    medianY: median != null ? s.y(median) : null
  }
}

const trim = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1))

export const money = (v: number | null | undefined): string => (v == null || !Number.isFinite(v) ? '' : `$${Math.round(v).toLocaleString('en-US')}`)

export function compactMoney(v: number): string {
  if (v === 0) return '$0'
  if (Math.abs(v) >= 1e6) return `$${trim(v / 1e6)}M`
  if (Math.abs(v) >= 1e3) return `$${trim(v / 1e3)}k`
  return `$${Math.round(v)}`
}

export const pct = (f: number | null): string => (f === null ? '' : `${f >= 0 ? '+' : '−'}${Math.abs(f * 100).toFixed(1)}%`)

export function quoteTitle(m: MarketPoint): string {
  return [
    `${m.source ?? 'Quote'}${m.tender ? ` · tender ${m.tender}` : ''} · ${m.date}`,
    m.item ?? '',
    `${money(m.price_norm)} at 2,500 kVA${m.native ? ' (native: a 2,500 kVA quote)' : ` (scaled from ${m.kva ? `${m.kva.toLocaleString('en-US')} kVA` : 'another size'}, ${money(m.price_native)} as bid)`}`,
    m.n_bids ? `${m.n_bids} bid${m.n_bids === 1 ? '' : 's'}${m.price_norm_median ? `, median ${money(m.price_norm_median)}` : ''}` : '',
    m.flags?.length ? `Flags: ${m.flags.join(', ')}` : '',
    m.source_url ? 'Click to open the bid tab' : 'No source link'
  ]
    .filter(Boolean)
    .join('\n')
}
