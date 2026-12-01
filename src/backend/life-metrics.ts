import { execFile, spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import type { SessionSummary } from '../shared/sessions'
import {
  addDays,
  bucket,
  dashboard,
  dayKey,
  METRIC_SOURCES,
  METRICS,
  readDue,
  readPrompt,
  type Collected,
  type DailyRead,
  type LifeDashboard,
  type Point,
  type SourceState,
  type SourceStatus
} from '../shared/life-metrics'
import type { LifeStore } from './life-store'

const HOME = homedir()
const DAY_MS = 86_400_000
const LOOKBACK_DAYS = 45
const EVERY_MS = 30 * 60_000
const APPLE_EPOCH_S = 978_307_200
const READ_MODEL = process.env.HARNESS_LIFE_READ_MODEL || 'claude-sonnet-5-5'

const now = () => new Date().toISOString()
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 300)
const label = (id: string) => METRIC_SOURCES.find((s) => s.id === id)?.label ?? id
const hostOf = (id: string) => METRIC_SOURCES.find((s) => s.id === id)?.host ?? 'mac'

function state(id: string, status: SourceStatus, note: string, since: number | null = null): SourceState {
  return { id, label: label(id), host: hostOf(id), status, note, since: since === null ? null : dayKey(since), checkedAt: now() }
}

const fdaHint = (e: unknown) => (/authoriz|permission|not permitted|unable to open/i.test(errText(e)) ? ' Give Neurath Full Disk Access in System Settings › Privacy & Security, then reload.' : '')

function readDb(path: string): DatabaseSync {
  return new DatabaseSync(path, { readOnly: true })
}

const APP_NAMES: Record<string, string> = {
  'com.brave.Browser': 'Brave',
  'com.apple.Safari': 'Safari',
  'com.google.Chrome': 'Chrome',
  'com.microsoft.VSCode': 'VS Code',
  'com.todesktop.230313mzl4w4u92': 'Cursor',
  'com.googlecode.iterm2': 'iTerm',
  'com.apple.Terminal': 'Terminal',
  'com.mitchellh.ghostty': 'Ghostty',
  'com.apple.MobileSMS': 'Messages',
  'net.whatsapp.WhatsApp': 'WhatsApp',
  'com.apple.finder': 'Finder',
  'com.apple.Preview': 'Preview',
  'com.anthropic.claudefordesktop': 'Claude',
  'com.openai.chat': 'ChatGPT',
  'com.spotify.client': 'Spotify',
  'com.apple.mail': 'Mail',
  'com.apple.iCal': 'Calendar',
  'com.apple.Notes': 'Notes',
  'com.tinyspeck.slackmacgap': 'Slack',
  'com.hnc.Discord': 'Discord',
  'ru.keepcoder.Telegram': 'Telegram',
  'com.apple.systempreferences': 'System Settings'
}

export function appName(bundle: string): string {
  if (APP_NAMES[bundle]) return APP_NAMES[bundle]
  if (/neurath|harness/i.test(bundle)) return 'Neurath'
  const last = bundle.split('.').filter(Boolean).pop() ?? bundle
  return last.charAt(0).toUpperCase() + last.slice(1)
}

function screenTime(since: number): Collected {
  const path = join(HOME, 'Library/Application Support/Knowledge/knowledgeC.db')
  if (!existsSync(path)) return { sources: [state('screen', 'connect', 'macOS’s app-usage log isn’t on this Mac (knowledgeC.db missing)')], metrics: {} }
  try {
    const db = readDb(path)
    try {
      const rows = db.prepare("SELECT ZSTARTDATE AS s, ZENDDATE AS e, ZVALUESTRING AS app FROM ZOBJECT WHERE ZSTREAMNAME = '/app/usage' AND ZSTARTDATE > ?").all(since / 1000 - APPLE_EPOCH_S) as { s: number; e: number; app: string | null }[]
      const first = db.prepare("SELECT MIN(ZSTARTDATE) AS s FROM ZOBJECT WHERE ZSTREAMNAME = '/app/usage'").get() as { s: number | null }
      const points: Point[] = rows.filter((r) => r.e > r.s && r.e - r.s < 12 * 3600).map((r) => [(r.s + APPLE_EPOCH_S) * 1000, (r.e - r.s) / 3600, appName(r.app ?? '?')])
      const from = Math.max(since, first.s ? (first.s + APPLE_EPOCH_S) * 1000 + DAY_MS : since)
      return { sources: [state('screen', 'ok', `${rows.length.toLocaleString('en')} app sessions in ${LOOKBACK_DAYS} days`, from)], metrics: { 'screen.mac': { from, points } } }
    } finally {
      db.close()
    }
  } catch (e) {
    return { sources: [state('screen', 'error', `Couldn’t read the app-usage log: ${errText(e)}.${fdaHint(e)}`)], metrics: {} }
  }
}

function calendar(since: number): Collected {
  const path = join(HOME, 'Library/Group Containers/group.com.apple.calendar/Calendar.sqlitedb')
  if (!existsSync(path)) return { sources: [state('calendar', 'connect', 'No local Calendar store: add his calendars in Calendar on the Mac')], metrics: {} }
  try {
    const db = readDb(path)
    try {
      const until = Date.now() / 1000 + DAY_MS / 1000
      const rows = db
        .prepare('SELECT o.occurrence_date AS s, COALESCE(o.occurrence_end_date, o.occurrence_date) AS e FROM OccurrenceCache o JOIN CalendarItem i ON i.ROWID = o.event_id WHERE i.all_day = 0 AND o.occurrence_date BETWEEN ? AND ?')
        .all(since / 1000 - APPLE_EPOCH_S, until - APPLE_EPOCH_S) as { s: number; e: number }[]
      const events: Point[] = rows.map((r) => [(r.s + APPLE_EPOCH_S) * 1000, 1])
      const hours: Point[] = rows.map((r) => [(r.s + APPLE_EPOCH_S) * 1000, Math.max(0, Math.min(24, (r.e - r.s) / 3600))])
      return { sources: [state('calendar', 'ok', `${rows.length} timed events in ${LOOKBACK_DAYS} days`, since)], metrics: { 'calendar.events': { from: since, points: events }, 'calendar.hours': { from: since, points: hours } } }
    } finally {
      db.close()
    }
  } catch (e) {
    return { sources: [state('calendar', 'error', `Couldn’t read Calendar: ${errText(e)}.${fdaHint(e)}`)], metrics: {} }
  }
}

const CHROME_EPOCH_US = 11_644_473_600_000_000n

function browsing(since: number): Collected {
  const path = join(HOME, 'Library/Application Support/BraveSoftware/Brave-Browser/Default/History')
  if (!existsSync(path)) return { sources: [state('browser', 'connect', 'No Brave history on this Mac')], metrics: {} }
  const dir = mkdtempSync(join(tmpdir(), 'life-history-'))
  try {
    copyFileSync(path, join(dir, 'History'))
    const db = readDb(join(dir, 'History'))
    try {
      const us = BigInt(Math.floor(since)) * 1000n + CHROME_EPOCH_US
      const q = db.prepare('SELECT v.visit_time AS t, u.url AS url FROM visits v JOIN urls u ON u.id = v.url WHERE v.visit_time > ? AND (v.transition & 255) NOT IN (3, 4)')
      q.setReadBigInts(true)
      const rows = q.all(us) as { t: bigint; url: string }[]
      const points: Point[] = rows.map((r) => [Number((r.t - CHROME_EPOCH_US) / 1000n), 1, /^[a-z-]+:\/\/(?:www\.)?([^/:?#]+)/i.exec(r.url)?.[1] ?? 'other'])
      return { sources: [state('browser', 'ok', `${rows.length.toLocaleString('en')} page visits in ${LOOKBACK_DAYS} days`, since)], metrics: { 'web.visits': { from: since, points } } }
    } finally {
      db.close()
    }
  } catch (e) {
    return { sources: [state('browser', 'error', `Couldn’t read Brave’s history: ${errText(e)}`)], metrics: {} }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function xFeeds(store: LifeStore, since: number): Collected {
  const metrics: Collected['metrics'] = {}
  let total = 0
  let start = since
  for (const [feed, id] of [['x.likes', 'x.likes'], ['x.bookmarks', 'x.bookmarks']] as const) {
    const { first, times } = store.seenTimes(feed, new Date(since).toISOString())
    if (!first) continue
    const from = Math.max(since, new Date(`${addDays(dayKey(Date.parse(first)), 2)}T00:00:00`).getTime())
    start = Math.max(start, from)
    metrics[id] = { from, points: times.map((t) => [Date.parse(t), 1] as Point) }
    total += times.length
  }
  if (!Object.keys(metrics).length) return { sources: [state('x', 'connect', 'Sign in to X under Sources to sync likes and bookmarks')], metrics }
  return { sources: [state('x', 'ok', `${total.toLocaleString('en')} tweets newly seen in ${LOOKBACK_DAYS} days`, start)], metrics }
}

const HEALTH_FILES = [join(HOME, 'Downloads/export.zip'), join(HOME, 'Downloads/apple_health_export/export.xml')]
const HEALTH_DAYS = 400
const HEALTH_DIR = join(HOME, '.neurath/life/health')

interface HealthMeta {
  file: string
  source?: string
  mtimeMs: number
  size?: number
  at: string
  days: number
  metrics: string[]
  first?: string
  last: string
}

export function healthStale(meta: Pick<HealthMeta, 'file' | 'source' | 'mtimeMs' | 'size'> | null, found: { file: string; mtimeMs: number; size: number }): boolean {
  if (!meta) return true
  return (meta.source ?? meta.file) !== found.file || meta.mtimeMs !== found.mtimeMs || meta.size !== found.size
}

function keepCopy(file: string, mtimeMs: number): string {
  mkdirSync(HEALTH_DIR, { recursive: true })
  const ext = file.endsWith('.zip') ? '.zip' : '.xml'
  const dest = join(HEALTH_DIR, `export-${new Date(mtimeMs).toISOString().slice(0, 19).replace(/[:T]/g, '-')}${ext}`)
  if (!existsSync(dest)) copyFileSync(file, dest)
  return dest
}

const healthDate = (s: string) => Date.parse(s.replace(' ', 'T').replace(/ ([+-]\d\d)(\d\d)$/, '$1:$2'))

export function healthLine(line: string, cutoff: string, out: Record<string, Point[]>): void {
  const t = line.trimStart()
  const rec = t.startsWith('<Record ')
  if (!rec && !t.startsWith('<Workout ')) return
  if (rec && !/SleepAnalysis|StepCount|HeartRate"|RestingHeartRate|ActiveEnergyBurned|DistanceWalkingRunning/.test(t.slice(0, 120))) return
  const a: Record<string, string> = {}
  for (const m of t.matchAll(/(\w+)="([^"]*)"/g)) a[m[1]] = m[2]
  if (!a.startDate || a.startDate < cutoff) return
  const start = healthDate(a.startDate)
  const end = healthDate(a.endDate ?? a.startDate)
  if (!Number.isFinite(start)) return
  const src = a.sourceName ?? ''
  if (!rec) {
    const mins = Number(a.duration) * (a.durationUnit === 'hr' ? 60 : a.durationUnit === 's' ? 1 / 60 : 1)
    if (Number.isFinite(mins) && mins > 0) (out['health.workout'] ??= []).push([start, mins, (a.workoutActivityType ?? '').replace('HKWorkoutActivityType', '')])
    return
  }
  const v = Number(a.value)
  if (a.type === 'HKCategoryTypeIdentifierSleepAnalysis') {
    if (/Asleep/.test(a.value ?? '') && end > start) (out['health.sleep'] ??= []).push([end, (end - start) / 3_600_000, src])
  } else if (a.type === 'HKQuantityTypeIdentifierStepCount' && Number.isFinite(v)) (out['health.steps'] ??= []).push([start, v, src])
  else if (a.type === 'HKQuantityTypeIdentifierRestingHeartRate' && Number.isFinite(v)) (out['health.restingHr'] ??= []).push([start, v])
  else if (a.type === 'HKQuantityTypeIdentifierHeartRate' && Number.isFinite(v)) (out['health.heartRate'] ??= []).push([start, v])
  else if (a.type === 'HKQuantityTypeIdentifierDistanceWalkingRunning' && Number.isFinite(v)) (out['health.distance'] ??= []).push([start, a.unit === 'mi' ? v * 1.609344 : a.unit === 'm' ? v / 1000 : v, src])
  else if (a.type === 'HKQuantityTypeIdentifierActiveEnergyBurned' && Number.isFinite(v)) (out['health.energy'] ??= []).push([start, a.unit === 'kJ' ? v / 4.184 : v, src])
}

async function readHealth(file: string): Promise<Record<string, Point[]>> {
  const cutoff = dayKey(Date.now() - HEALTH_DAYS * DAY_MS)
  const out: Record<string, Point[]> = {}
  const child = file.endsWith('.zip') ? spawn('unzip', ['-p', file, '*/export.xml'], { stdio: ['ignore', 'pipe', 'pipe'] }) : spawn('cat', [file], { stdio: ['ignore', 'pipe', 'pipe'] })
  let err = ''
  child.stderr.on('data', (d) => (err += d))
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  for await (const line of lines) healthLine(line, cutoff, out)
  const code: number = await new Promise((r) => (child.exitCode !== null ? r(child.exitCode) : child.on('close', (c) => r(c ?? 0))))
  if (code !== 0 && !Object.keys(out).length) throw new Error(err.trim() || `reading the export failed (${code})`)
  return out
}

let healthBusy: Promise<void> | null = null

export async function importHealth(store: LifeStore, path?: unknown): Promise<{ file: string; days: number; metrics: string[] }> {
  const source = typeof path === 'string' && path ? path.replace(/^~(?=\/)/, HOME) : HEALTH_FILES.find((f) => existsSync(f))
  if (!source || !existsSync(source)) throw new Error('No Apple Health export found: on the iPhone, Health › profile › Export All Health Data, then AirDrop export.zip to this Mac’s Downloads')
  const st = statSync(source)
  const file = source.startsWith(HEALTH_DIR) ? source : keepCopy(source, st.mtimeMs)
  const points = await readHealth(file)
  if (!Object.keys(points).length) throw new Error(`no health records from the last ${HEALTH_DAYS} days in ${source.replace(HOME, '~')}`)
  const today = dayKey(Date.now())
  let days = 0
  const metrics: string[] = []
  for (const def of METRICS.filter((m) => m.source === 'health')) {
    const ps = points[def.id]
    if (!ps?.length) continue
    const from = Math.min(...ps.map((p) => p[0]))
    const rows = bucket(def, from, ps, today).filter((r) => r.value > 0 || def.id === 'health.workout')
    store.putDays(def.id, dayKey(from), rows)
    days = Math.max(days, rows.length)
    metrics.push(def.id)
  }
  let first = Infinity
  let last = -Infinity
  for (const ps of Object.values(points)) for (const p of ps) (first = Math.min(first, p[0])), (last = Math.max(last, p[0]))
  const meta: HealthMeta = { file, source, mtimeMs: st.mtimeMs, size: st.size, at: now(), days, metrics, first: dayKey(first), last: dayKey(last) }
  store.setMeta('health.export', JSON.stringify(meta))
  store.setMeta('health.error', '')
  return { file, days, metrics }
}

function health(store: LifeStore): SourceState {
  let meta: HealthMeta | null = null
  try {
    meta = JSON.parse(store.meta('health.export') ?? 'null')
  } catch {
    meta = null
  }
  const file = HEALTH_FILES.find((f) => existsSync(f))
  const st = file ? statSync(file) : null
  if (file && st && healthStale(meta, { file, mtimeMs: st.mtimeMs, size: st.size }) && !healthBusy) {
    healthBusy = importHealth(store, file)
      .then(() => undefined, (e) => store.setMeta('health.error', errText(e)))
      .finally(() => (healthBusy = null))
  }
  if (healthBusy) return state('health', 'ok', `Reading the Apple Health export at ${file?.replace(HOME, '~')}…`)
  if (meta) return { ...state('health', 'ok', `Imported ${meta.at.slice(0, 10)}: ${meta.first ? `${meta.first} to ` : 'through '}${meta.last}, kept in ${meta.file.replace(HOME, '~')}. Export again from the iPhone to Downloads to add newer days`), since: null }
  const err = store.meta('health.error')
  if (err) return state('health', 'error', `Couldn’t read the Apple Health export: ${err}`)
  return state('health', 'connect', 'On the iPhone: Health › profile picture › Export All Health Data, then AirDrop export.zip to this Mac. It is read from Downloads automatically (sleep, steps, resting heart rate, workouts, active energy)')
}

const REPO_ROOTS = ['', 'Desktop', 'desktop', 'Developer', '.seer', 'Desktop/Venture', 'Desktop/compute-product']
const SKIP_REPOS = /\/(\.oh-my-zsh|\.neurath\/notes|node_modules)(\/|$)/

function repos(): string[] {
  const out = new Set<string>()
  for (const r of REPO_ROOTS) {
    const root = join(HOME, r)
    let names: string[]
    try {
      names = readdirSync(root)
    } catch {
      continue
    }
    for (const n of names) {
      const dir = join(root, n)
      if (!SKIP_REPOS.test(dir) && existsSync(join(dir, '.git'))) out.add(dir)
    }
  }
  for (const extra of ['Desktop/neurath', '.neurath/tasks.noindex/dev']) if (existsSync(join(HOME, extra, '.git'))) out.add(join(HOME, extra))
  return [...out]
}

const gitLog = (dir: string, days: number) =>
  new Promise<string>((resolve) => execFile('git', ['-C', dir, 'log', '--all', `--since=${days}.days`, '--format=%H %at'], { maxBuffer: 32 << 20, timeout: 30_000 }, (err, out) => resolve(err ? '' : out)))

async function git(since: number): Promise<Collected & { repos: number }> {
  const dirs = repos()
  const days = Math.ceil((Date.now() - since) / DAY_MS) + 1
  const points: Point[] = []
  for (let i = 0; i < dirs.length; i += 6)
    for (const out of await Promise.all(dirs.slice(i, i + 6).map((d) => gitLog(d, days))))
      for (const line of out.split('\n')) {
        const [sha, at] = line.split(' ')
        if (sha && at) points.push([Number(at) * 1000, 1, sha])
      }
  return { repos: dirs.length, sources: [state('git', 'ok', `${dirs.length} repos`, since)], metrics: { 'git.commits': { from: since, points } } }
}

function learn(since: number): Collected {
  const root = join(HOME, 'lessons/data')
  if (!existsSync(root)) return { sources: [state('learn', 'connect', 'Lessons’s data isn’t on this machine')], metrics: {} }
  const sent: Point[] = []
  const minutes: Point[] = []
  const concepts: Point[] = []
  try {
    for (const f of readdirSync(join(root, 'chats')).filter((n) => n.endsWith('.json'))) {
      const chat = JSON.parse(readFileSync(join(root, 'chats', f), 'utf8')) as { messages?: { role?: string; timestamp?: string | number }[] }
      const times = (chat.messages ?? []).map((m) => ({ role: m.role, t: Number(m.timestamp) })).filter((m) => Number.isFinite(m.t) && m.t >= since)
      for (const m of times) if (m.role === 'user') sent.push([m.t, 1])
      const ts = times.map((m) => m.t).sort((a, b) => a - b)
      for (let i = 1; i < ts.length; i++) if (ts[i] - ts[i - 1] < 15 * 60_000) minutes.push([ts[i], (ts[i] - ts[i - 1]) / 60_000])
    }
    const nodes = join(root, 'graph/nodes.jsonl')
    if (existsSync(nodes))
      for (const line of readFileSync(nodes, 'utf8').split('\n')) {
        const at = /"createdAt":"([^"]+)"/.exec(line)?.[1]
        const t = at ? Date.parse(at) : NaN
        if (t >= since) concepts.push([t, 1])
      }
  } catch (e) {
    return { sources: [state('learn', 'error', `Couldn’t read Lessons’s data: ${errText(e)}`)], metrics: {} }
  }
  return {
    sources: [state('learn', 'ok', `${sent.length} tutor messages and ${concepts.length} concepts in ${LOOKBACK_DAYS} days. Flashcard ratings stay in the Flashcards page’s own storage, so they aren’t counted yet`, since)],
    metrics: { 'learn.messages': { from: since, points: sent }, 'learn.minutes': { from: since, points: minutes }, 'learn.concepts': { from: since, points: concepts } }
  }
}

function sessionsOf(list: SessionSummary[], since: number): Collected {
  const metrics: Collected['metrics'] = {}
  const sources: SourceState[] = []
  for (const [provider, id] of [['claude-code', 'claude'], ['codex', 'codex']] as const) {
    const points: Point[] = []
    for (const s of list) {
      if (s.provider !== provider) continue
      const t = Date.parse(s.startedAt ?? s.updatedAt)
      if (t >= since) points.push([t, 1, s.id])
    }
    metrics[`${id}.sessions`] = { from: since, points }
    sources.push(state(id, 'ok', `${new Set(points.map((p) => p[2])).size} sessions in ${LOOKBACK_DAYS} days`, since))
  }
  return { sources, metrics }
}

export async function collectLocal(): Promise<Collected> {
  const since = Date.now() - LOOKBACK_DAYS * DAY_MS
  return merge([await git(since), learn(since)])
}

function merge(parts: Collected[]): Collected {
  const out: Collected = { sources: [], metrics: {} }
  for (const p of parts) {
    for (const s of p.sources) {
      const had = out.sources.find((x) => x.id === s.id)
      if (!had) out.sources.push({ ...s })
      else {
        had.status = had.status === 'ok' || s.status === 'ok' ? 'ok' : had.status === 'error' || s.status === 'error' ? 'error' : 'connect'
        had.note = `${had.note}; ${s.note}`
      }
    }
    for (const [id, m] of Object.entries(p.metrics)) {
      const had = out.metrics[id]
      out.metrics[id] = had ? { from: Math.min(had.from, m.from), points: had.points.concat(m.points) } : { from: m.from, points: [...m.points] }
    }
  }
  return out
}

export interface DashboardDeps {
  store: () => LifeStore
  sessions: () => Promise<SessionSummary[]>
  remote: () => Promise<Collected> | null
}

const LAST_SOURCES = 'dash.sources'
const LAST_READ = 'dash.read'

export class LifeDashboardHost {
  private collecting: Promise<void> | null = null
  private readTry = 0
  private reading: Promise<DailyRead | null> | null = null
  private readError: string | null = null

  constructor(private deps: DashboardDeps) {}

  view(): LifeDashboard {
    const s = this.deps.store()
    const today = dayKey(Date.now())
    let sources: SourceState[] = []
    try {
      sources = JSON.parse(s.meta(LAST_SOURCES) ?? '[]')
    } catch {
      sources = []
    }
    const shown = METRIC_SOURCES.map((d) => sources.find((x) => x.id === d.id) ?? { id: d.id, label: d.label, host: d.host, status: 'connect' as const, note: process.platform === 'darwin' ? 'Not read yet: the first collection is running' : 'Read on the Mac only', since: null, checkedAt: now() })
    if (process.platform === 'darwin') {
      const hs = health(s)
      const i = shown.findIndex((x) => x.id === 'health')
      shown[i] = hs
    }
    if (!this.collecting && Date.now() - Date.parse(s.meta('dash.collectedAt') ?? '0') > EVERY_MS) void this.collect()
    return dashboard(s.days(addDays(today, -60)), shown, today, { read: this.read(), readError: this.readError, collectedAt: s.meta('dash.collectedAt'), collecting: !!this.collecting })
  }

  private read(): DailyRead | null {
    try {
      return JSON.parse(this.deps.store().meta(LAST_READ) ?? 'null')
    } catch {
      return null
    }
  }

  collect(): Promise<void> {
    this.collecting ??= this.collectOnce().finally(() => (this.collecting = null))
    return this.collecting
  }

  private async collectOnce(): Promise<void> {
    const store = this.deps.store()
    const since = Date.now() - LOOKBACK_DAYS * DAY_MS
    const parts: Collected[] = [await git(since), xFeeds(store, since)]
    try {
      parts.push(sessionsOf(await this.deps.sessions(), since))
    } catch (e) {
      parts.push({ sources: [state('claude', 'error', `Couldn’t list sessions: ${errText(e)}`), state('codex', 'error', `Couldn’t list sessions: ${errText(e)}`)], metrics: {} })
    }
    if (process.platform === 'darwin') parts.push(screenTime(since), calendar(since), browsing(since))
    const far = this.deps.remote()
    if (far) {
      try {
        const r = await far
        parts.push({ sources: r.sources.map((s) => ({ ...s, note: `devbox: ${s.note}` })), metrics: r.metrics })
      } catch (e) {
        const why = /unknown backend method/i.test(errText(e)) ? 'devbox’s backend is older than this collector; it counts once devbox runs the new build' : `devbox didn’t answer: ${errText(e)}`
        parts.push({ sources: [state('learn', 'error', why), state('git', 'ok', `devbox’s repos missing: ${why}`)], metrics: {} })
      }
    } else parts.push(learn(since))
    const all = merge(parts)
    const today = dayKey(Date.now())
    for (const def of METRICS) {
      const m = all.metrics[def.id]
      if (!m) continue
      store.putDays(def.id, dayKey(m.from), bucket(def, m.from, m.points, today))
    }
    store.setMeta(LAST_SOURCES, JSON.stringify(all.sources))
    store.setMeta('dash.collectedAt', now())
    if (readDue(this.read(), today, this.readTry, Date.now())) void this.writeRead()
  }

  writeRead(): Promise<DailyRead | null> {
    this.reading ??= this.writeReadOnce().finally(() => (this.reading = null))
    return this.reading
  }

  private async writeReadOnce(): Promise<DailyRead | null> {
    this.readTry = Date.now()
    const d = this.view()
    if (!d.metrics.length) {
      this.readError = 'No metrics collected yet'
      return null
    }
    try {
      const text = (await claudeOnce(readPrompt(d), READ_MODEL)).trim()
      if (!text) throw new Error('the model answered with nothing')
      const read: DailyRead = { day: d.today, text, at: now(), model: READ_MODEL }
      this.deps.store().setMeta(LAST_READ, JSON.stringify(read))
      this.readError = null
      return read
    } catch (e) {
      this.readError = `The daily read failed: ${errText(e)}`
      return null
    }
  }

  start(): void {
    setTimeout(() => void this.collect().catch((e) => console.error('life dashboard:', errText(e))), 90_000).unref()
    setInterval(() => void this.collect().catch((e) => console.error('life dashboard:', errText(e))), EVERY_MS).unref()
  }
}

function claudeOnce(prompt: string, model: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn('claude', ['-p', '--model', model, '--tools', '', '--no-session-persistence', '--setting-sources', '', '--strict-mcp-config', '--output-format', 'text'], { stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      p.kill()
      reject(new Error('timed out after 3 minutes'))
    }, 180_000)
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (err += d))
    p.on('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    p.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve(out)
      else reject(new Error(err.trim() || `claude exited ${code}`))
    })
    p.stdin.end(prompt)
  })
}
