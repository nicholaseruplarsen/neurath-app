export type MetricAgg = 'sum' | 'avg' | 'distinct' | 'maxBySource'
export type MetricUnit = 'h' | 'min' | 'count' | 'bpm' | 'kcal' | 'steps' | 'usd' | 'km'
export type MetricGroup = 'body' | 'mind' | 'work' | 'people' | 'attention' | 'saved'

export interface MetricDef {
  id: string
  label: string
  group: MetricGroup
  unit: MetricUnit
  agg: MetricAgg
  source: string
  better?: 'up' | 'down'
  breakdown?: boolean
  about: string
}

export const METRIC_GROUPS: { id: MetricGroup; label: string }[] = [
  { id: 'body', label: 'Body' },
  { id: 'mind', label: 'Study' },
  { id: 'work', label: 'Work' },
  { id: 'people', label: 'People and time' },
  { id: 'attention', label: 'Attention' },
  { id: 'saved', label: 'Saved' }
]

export const METRICS: MetricDef[] = [
  { id: 'health.sleep', label: 'Sleep', group: 'body', unit: 'h', agg: 'maxBySource', source: 'health', better: 'up', about: 'Hours asleep, counted on the day the sleep ended (Apple Health)' },
  { id: 'health.steps', label: 'Steps', group: 'body', unit: 'steps', agg: 'maxBySource', source: 'health', better: 'up', about: 'Steps (Apple Health; the device that counted most that day)' },
  { id: 'health.restingHr', label: 'Resting heart rate', group: 'body', unit: 'bpm', agg: 'avg', source: 'health', better: 'down', about: 'Resting heart rate (Apple Health)' },
  { id: 'health.heartRate', label: 'Heart rate', group: 'body', unit: 'bpm', agg: 'avg', source: 'health', about: 'Average of all heart-rate readings that day (Apple Health)' },
  { id: 'health.distance', label: 'Walking distance', group: 'body', unit: 'km', agg: 'maxBySource', source: 'health', better: 'up', about: 'Walking and running distance (Apple Health; the device that counted most that day)' },
  { id: 'health.workout', label: 'Workouts', group: 'body', unit: 'min', agg: 'sum', source: 'health', better: 'up', about: 'Minutes of logged workouts (Apple Health)' },
  { id: 'health.energy', label: 'Active energy', group: 'body', unit: 'kcal', agg: 'maxBySource', source: 'health', better: 'up', about: 'Active energy burned (Apple Health)' },
  { id: 'learn.messages', label: 'Tutor messages', group: 'mind', unit: 'count', agg: 'sum', source: 'learn', better: 'up', about: 'Messages you sent to the Lessons tutor' },
  { id: 'learn.minutes', label: 'Tutor time', group: 'mind', unit: 'min', agg: 'sum', source: 'learn', better: 'up', about: 'Minutes in Lessons chats: gaps under 15 minutes between messages, added up' },
  { id: 'learn.concepts', label: 'Concepts added', group: 'mind', unit: 'count', agg: 'sum', source: 'learn', better: 'up', about: 'Concepts added to the Lessons study graph' },
  { id: 'git.commits', label: 'Commits', group: 'work', unit: 'count', agg: 'distinct', source: 'git', about: 'Commits in your repos on the Mac and devbox, yours and your agents’, each counted once' },
  { id: 'claude.sessions', label: 'Claude Code sessions', group: 'work', unit: 'count', agg: 'distinct', source: 'claude', about: 'Claude Code sessions started on the Mac and devbox (yours and your agents’)' },
  { id: 'codex.sessions', label: 'Codex sessions', group: 'work', unit: 'count', agg: 'distinct', source: 'codex', about: 'Codex sessions started on the Mac and devbox' },
  { id: 'calendar.events', label: 'Calendar events', group: 'people', unit: 'count', agg: 'sum', source: 'calendar', about: 'Timed events in Calendar (all-day ones left out)' },
  { id: 'calendar.hours', label: 'Hours booked', group: 'people', unit: 'h', agg: 'sum', source: 'calendar', about: 'Hours of timed Calendar events' },
  { id: 'screen.mac', label: 'Mac screen time', group: 'attention', unit: 'h', agg: 'sum', source: 'screen', better: 'down', breakdown: true, about: 'Hours with an app in front on the Mac (macOS’s own app-usage log)' },
  { id: 'web.visits', label: 'Pages visited', group: 'attention', unit: 'count', agg: 'sum', source: 'browser', breakdown: true, about: 'Page visits in Brave on the Mac' },
  { id: 'x.likes', label: 'Tweets liked', group: 'saved', unit: 'count', agg: 'sum', source: 'x', about: 'Tweets you liked, by the day the sync first saw them' },
  { id: 'x.bookmarks', label: 'Tweets bookmarked', group: 'saved', unit: 'count', agg: 'sum', source: 'x', about: 'Tweets you bookmarked, by the day the sync first saw them' }
]

export const metricDef = (id: string): MetricDef | undefined => METRICS.find((m) => m.id === id)

export type SourceStatus = 'ok' | 'connect' | 'error'

export interface SourceDef {
  id: string
  label: string
  host: 'mac' | 'devbox' | 'both'
  from: string
}

export const METRIC_SOURCES: SourceDef[] = [
  { id: 'health', label: 'Apple Health', host: 'mac', from: 'an Apple Health export (export.zip) in the Mac’s Downloads' },
  { id: 'learn', label: 'Learn', host: 'devbox', from: 'Lessons’s chats and study graph on devbox' },
  { id: 'git', label: 'Git', host: 'both', from: 'git log in the repos under ~, ~/Desktop and ~/.seer on both machines' },
  { id: 'claude', label: 'Claude Code', host: 'both', from: 'the session list Chats on this machine reads, both machines' },
  { id: 'codex', label: 'Codex', host: 'both', from: 'the session list Chats on this machine reads, both machines' },
  { id: 'calendar', label: 'Calendar', host: 'mac', from: 'Calendar’s local store on the Mac' },
  { id: 'screen', label: 'Screen time', host: 'mac', from: 'macOS’s app-usage log (knowledgeC.db)' },
  { id: 'browser', label: 'Browsing', host: 'mac', from: 'Brave’s local history on the Mac' },
  { id: 'x', label: 'X', host: 'mac', from: 'the Life data sync (likes and bookmarks)' }
]

export const PROPOSED_SOURCES: { id: string; label: string; metrics: string; needs: string }[] = [
  { id: 'bank', label: 'Bank accounts', metrics: 'balance, spending per day, by category', needs: 'your OK and a bank sign-in through an open-banking reader (e.g. GoCardless Bank Account Data, free for EU banks); the token would live on the Mac' },
  { id: 'brokerage', label: 'Brokerage', metrics: 'portfolio value and daily change', needs: 'your OK and a read-only report token from the broker (e.g. an Interactive Brokers Flex Query token)' },
  { id: 'lifts', label: 'Lifts', metrics: 'sets, volume and top lifts per session', needs: 'which app you log lifts in; e.g. Hevy’s API needs Hevy Pro and an API key' },
  { id: 'iphone-screen', label: 'iPhone screen time', metrics: 'phone hours and pickups', needs: 'Screen Time › Share Across Devices on the iPhone; the Mac log then may carry phone usage too' },
  { id: 'health-auto', label: 'Apple Health, automatic', metrics: 'sleep, steps and heart rate every day without re-exporting', needs: 'an iPhone app that pushes Health data on a schedule (e.g. Health Auto Export, a paid app)' }
]

export interface SourceState {
  id: string
  label: string
  host: 'mac' | 'devbox' | 'both'
  status: SourceStatus
  note: string
  since: string | null
  checkedAt: string
}

export type Point = [number, number, string?]

export interface Collected {
  sources: SourceState[]
  metrics: Record<string, { from: number; points: Point[] }>
}

export interface DayValue {
  day: string
  value: number
  top?: { label: string; value: number }[]
}

export const pad2 = (n: number): string => String(n).padStart(2, '0')

export function dayKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return dayKey(new Date(y, m - 1, d + n, 12).getTime())
}

export function dayRange(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = from; d <= to && out.length < 4000; d = addDays(d, 1)) out.push(d)
  return out
}

export function bucket(def: Pick<MetricDef, 'agg' | 'breakdown'>, from: number, points: Point[], today: string, topN = 3): DayValue[] {
  const start = dayKey(from)
  const by = new Map<string, Point[]>()
  for (const p of points) {
    const k = dayKey(p[0])
    if (k < start || k > today) continue
    let a = by.get(k)
    if (!a) by.set(k, (a = []))
    a.push(p)
  }
  const out: DayValue[] = []
  for (const day of dayRange(start, today)) {
    const ps = by.get(day) ?? []
    let value: number | null
    if (def.agg === 'avg') value = ps.length ? ps.reduce((s, p) => s + p[1], 0) / ps.length : null
    else if (def.agg === 'distinct') value = new Set(ps.map((p) => p[2] ?? String(p[0]))).size
    else if (def.agg === 'maxBySource') {
      const per = new Map<string, number>()
      for (const p of ps) per.set(p[2] ?? '', (per.get(p[2] ?? '') ?? 0) + p[1])
      value = per.size ? Math.max(...per.values()) : 0
    } else value = ps.reduce((s, p) => s + p[1], 0)
    if (value === null) continue
    const row: DayValue = { day, value: round(value) }
    if (def.breakdown && ps.length) {
      const per = new Map<string, number>()
      for (const p of ps) if (p[2]) per.set(p[2], (per.get(p[2]) ?? 0) + p[1])
      row.top = [...per].sort((a, b) => b[1] - a[1]).slice(0, topN).map(([label, v]) => ({ label, value: round(v) }))
    }
    out.push(row)
  }
  return out
}

const round = (v: number): number => Math.round(v * 100) / 100

export interface MetricTrend {
  today: number | null
  yesterday: number | null
  avg7: number | null
  prevAvg7: number | null
  avg30: number | null
  change7: number | null
  days: number
}

function mean(values: (number | undefined)[]): number | null {
  const v = values.filter((x): x is number => typeof x === 'number')
  return v.length ? round(v.reduce((s, x) => s + x, 0) / v.length) : null
}

export function trend(values: Map<string, number>, today: string): MetricTrend {
  const back = (from: number, n: number) => Array.from({ length: n }, (_, i) => values.get(addDays(today, -(from + i))))
  const avg7 = mean(back(1, 7))
  const prevAvg7 = mean(back(8, 7))
  return {
    today: values.get(today) ?? null,
    yesterday: values.get(addDays(today, -1)) ?? null,
    avg7,
    prevAvg7,
    avg30: mean(back(1, 30)),
    change7: avg7 !== null && prevAvg7 ? round((avg7 - prevAvg7) / prevAvg7) : null,
    days: values.size
  }
}

export interface DashboardMetric {
  def: MetricDef
  series: (number | null)[]
  trend: MetricTrend
  top: { label: string; value: number }[] | null
}

export interface DailyRead {
  day: string
  text: string
  at: string
  model: string
}

export interface LifeDashboard {
  today: string
  days: string[]
  metrics: DashboardMetric[]
  sources: SourceState[]
  proposed: typeof PROPOSED_SOURCES
  read: DailyRead | null
  readError: string | null
  collectedAt: string | null
  collecting: boolean
}

export const DASHBOARD_DAYS = 30

export interface StoredDay {
  metric: string
  day: string
  value: number
  top: string | null
}

export function dashboard(rows: StoredDay[], sources: SourceState[], today: string, extra: Pick<LifeDashboard, 'read' | 'readError' | 'collectedAt' | 'collecting'>): LifeDashboard {
  const days = dayRange(addDays(today, -(DASHBOARD_DAYS - 1)), today)
  const by = new Map<string, Map<string, number>>()
  const tops = new Map<string, Map<string, string>>()
  for (const r of rows) {
    let m = by.get(r.metric)
    if (!m) by.set(r.metric, (m = new Map()))
    m.set(r.day, r.value)
    if (r.top) {
      let t = tops.get(r.metric)
      if (!t) tops.set(r.metric, (t = new Map()))
      t.set(r.day, r.top)
    }
  }
  const metrics: DashboardMetric[] = []
  for (const def of METRICS) {
    const values = by.get(def.id)
    if (!values?.size) continue
    const t = tops.get(def.id)
    const topRaw = t?.get(today) ?? t?.get(addDays(today, -1)) ?? null
    let top: DashboardMetric['top'] = null
    try {
      top = topRaw ? (JSON.parse(topRaw) as { label: string; value: number }[]) : null
    } catch {
      top = null
    }
    metrics.push({ def, series: days.map((d) => values.get(d) ?? null), trend: trend(values, today), top })
  }
  return { today, days, metrics, sources, proposed: PROPOSED_SOURCES, ...extra }
}

export function formatValue(v: number | null, unit: MetricUnit): string {
  if (v === null || !Number.isFinite(v)) return '–'
  if (unit === 'h') return v >= 10 ? `${Math.round(v)} h` : `${v.toFixed(1)} h`
  if (unit === 'min') return `${Math.round(v)} min`
  if (unit === 'bpm') return `${Math.round(v)} bpm`
  if (unit === 'kcal') return `${Math.round(v).toLocaleString('en')} kcal`
  if (unit === 'km') return `${v.toFixed(v >= 10 ? 0 : 1)} km`
  if (unit === 'usd') return `$${v.toFixed(v >= 100 ? 0 : 2)}`
  const r = Math.abs(v) >= 10 || Number.isInteger(v) ? Math.round(v) : Math.round(v * 10) / 10
  return r.toLocaleString('en')
}

export function readPrompt(d: LifeDashboard): string {
  const yesterday = addDays(d.today, -1)
  const rows = d.metrics.map((m) => {
    const t = m.trend
    const f = (v: number | null) => formatValue(v, m.def.unit)
    const ch = t.change7 === null ? '' : ` (${t.change7 >= 0 ? '+' : ''}${Math.round(t.change7 * 100)}% vs the week before)`
    const top = m.top?.length ? `; top: ${m.top.map((x) => `${x.label} ${formatValue(x.value, m.def.unit)}`).join(', ')}` : ''
    return `- ${m.def.label}${m.def.better ? ` (better ${m.def.better})` : ''}: ${yesterday} ${f(t.yesterday)}, today so far ${f(t.today)}, 7-day avg ${f(t.avg7)}${ch}, 30-day avg ${f(t.avg30)}${top}`
  })
  const missing = d.sources.filter((s) => s.status !== 'ok').map((s) => `${s.label} (${s.status})`)
  return [
    `You write Owner's daily read of his life dashboard: every metric his machines track about him, one value per local day. Today is ${d.today}; the last complete day is ${yesterday}.`,
    'Write 3 to 5 short plain sentences, no heading, no list, no greeting: what changed yesterday against his own 7- and 30-day averages, the biggest moves first, and any clear streak or turn in the 7-day trend. Use only the numbers below; never invent or extrapolate one. Call a change good or bad only for a metric marked with a better direction. No advice unless one metric moved sharply the wrong way, then at most one short clause. Plain words, no em dashes.',
    'Commits and Claude Code or Codex sessions include his agents’ work, so treat them as how busy his projects were, not as his own typing.',
    '',
    'Metrics:',
    ...rows,
    ...(missing.length ? ['', `Not connected or failing: ${missing.join(', ')}. Mention at most one, only if it matters.`] : [])
  ].join('\n')
}

export const readDue = (read: DailyRead | null, today: string, lastTryMs: number, nowMs: number): boolean => read?.day !== today && nowMs - lastTryMs > 60 * 60_000
