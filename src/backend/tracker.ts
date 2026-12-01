import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type {
  HiddenReason,
  TrackerArtifacts,
  TrackerColumn,
  TrackerCurves,
  TrackerLogs,
  TrackerOverview,
  TrackerProject,
  TrackerRun,
  TrackerRunRow,
  TrackerRuns,
  TrackerStatus,
  TrackerTrack,
  TrackerTree
} from '../shared/tracker'
import { crossHostRead } from './cross-host'
import { Tunnel } from './platform'

const URL_BASE = (process.env.HARNESS_TRACKER_URL || 'http://127.0.0.1:5057').replace(/\/+$/, '')
const CACHE = () => process.env.HARNESS_TRACKER_CACHE || join(homedir(), '.neurath', 'cache', 'tracker')
const CHUNK = 100_000
const SYNC_EVERY_MS = 20_000
const WARM_FOR_MS = 30 * 60_000
const KICK_AFTER_MS = 5_000
const CURVE_MAX = 1500
const TREE_PATH = '/api/addons/platform/tree'
const TREE_WAIT_MS = 250
const SHOWN_DEFAULT = 4
const LOG_PAGE = 2000
const REWRITE_TAG = 'neurtrack.rewrite'

type Cols = [number[], (number | null)[], number[]]

export interface CardSummary {
  run_id: string
  project: string
  effort: string | null
  title: string
  status: string
  started: number | null
  gate_a?: boolean | null
  card_project?: string
}

interface CRun {
  id: string
  exp: number
  name: string
  status: string
  start: number | null
  end: number | null
  lifecycle: string
  labels: string[]
  user: string
  params: Record<string, string>
  tags: Record<string, string>
  metrics: Record<string, Cols>
  applied: number
  rewrite?: string
}

interface CExp {
  id: number
  name: string
  lifecycle: string
  created: number | null
  updated: number | null
}

interface Delta {
  since: number
  seq: number
  head: number
  more: boolean
  experiments: CExp[]
  runs: { id: string; exp: number; name: string | null; status: string; start: number | null; end: number | null; lifecycle: string; labels: string[]; user: string }[]
  params: [string, string, string][]
  tags: [string, string, string | null][]
  dropped?: [string, string][]
  metrics: Record<string, Record<string, Cols>>
}

type PlatformTree = {
  projects?: {
    key: string
    name: string
    tracks?: { key: string; name: string; question?: string | null; status?: string | null; answer?: string | null; answer_post?: string | null; record?: Record<string, number> | null; experiments?: { seq: number; hidden?: string | null; status?: string | null }[] }[]
  }[]
}

const PREFIXED_POST_ID = /^(?:kb|post):\/*([\w-]+(?:\/[\w.-]+)*)$/i
const BARE_POST_ID = /^[\w-]+(\/[\w.-]+)+$/
export const postOf = (url: string | undefined | null): string | null => {
  const s = String(url ?? '').trim()
  const link = s.match(/[?&]post=([^&#]+)/)
  if (link) return decodeURIComponent(link[1])
  return s.match(PREFIXED_POST_ID)?.[1] ?? (BARE_POST_ID.test(s) ? s : null)
}

const POST_TAGS = ['rs.post_url', 'post_url', 'kb', 'rs.kb', 'rs.notes_url']
export const postOfTags = (t: Record<string, string>): string | null => {
  for (const k of POST_TAGS) {
    const p = postOf(t[k])
    if (p) return p
  }
  return null
}

const CONFIG_META_OR_ID_KEY = /(^|\.)args\.|^knobs\.|^summary\.(points|predictions|metrics|n_rows|exploratory|export_run_id)$|(^|\.)yyyymm$|^axis_value$/
const OUTCOME = /exploitab|loss|return|score|auc|acc|reward|brier|nll|precision|recall|error|regret/i
const defaultColumnRank = (k: string): number => {
  const o = OUTCOME.test(k) ? 0 : 1
  if (/^eval[/.]/.test(k)) return o
  if (/^train[/.]/.test(k)) return 2 + o
  if (o === 0) return 4
  return k.startsWith('summary.') ? 5 : 6
}

const SYSTEM_KEY = /^(system|sys|perf|time|timing)[/.]|(^|[/.])(_runtime|_step|_timestamp|epoch|wall|elapsed|fps|sps|lr|learning_rate)$/i
const SECONDARY_KEY = /(_min|_max|_std|_lo|_hi|\.lo\d*|\.hi\d*|_ci\d*(_(lo|hi))?|ci90_(lo|hi)|(^|[._])n|(^|[/._])n_\w+|count|seconds|_ms|days)$/i
const NOT_A_GROUP = /(^|[/._])(seed|note|notes|id|run_id|path|dir|file|commit|sha|time|date|start|end|host|steps?_trained|summary)([/._]|$)/i
const PRIMARY_KEY = /exploitab|loss|return|(^|[/._])ret$|score|auc|acc|reward|brier|nll|precision|recall|error|regret|pnl|sharpe|mae|rmse|skill|success|gates|win/i
const OVERVIEW_MAX = 300
const overviewRank = (k: string): number => {
  const last = k.split(/[/.]/).pop() ?? k
  const p = PRIMARY_KEY.test(last) || last === 'value' ? 0 : 1
  const minor = SECONDARY_KEY.test(k) ? 10 : 0
  if (/^eval[/.]/.test(k)) return p + minor
  if (/^train[/.]loss/i.test(k)) return 2 + minor
  if (p === 0) return (/^train[/.]/.test(k) ? 4 : 3) + minor
  if (/^train[/.]/.test(k)) return 5 + minor
  return (k.startsWith('summary.') ? 6 : 7) + minor
}

const SORT_KEYS =(a: Cols, from: number) => {
  for (let i = Math.max(1, from); i < a[0].length; i++) if (a[0][i] < a[0][i - 1] || (a[0][i] === a[0][i - 1] && a[2][i] < a[2][i - 1])) return true
  return false
}

function sortCols(c: Cols): Cols {
  const idx = c[0].map((_, i) => i).sort((x, y) => c[0][x] - c[0][y] || c[2][x] - c[2][y])
  return [idx.map((i) => c[0][i]), idx.map((i) => c[1][i]), idx.map((i) => c[2][i])]
}

function downsample(c: Cols, max = CURVE_MAX): { step: number[]; value: (number | null)[] } {
  const n = c[0].length
  if (n <= max) return { step: c[0].slice(), value: c[1].slice() }
  const buckets = Math.floor(max / 2)
  const size = n / buckets
  const step: number[] = []
  const value: (number | null)[] = []
  for (let b = 0; b < buckets; b++) {
    const from = Math.floor(b * size)
    const to = Math.min(n, Math.floor((b + 1) * size))
    let lo = -1
    let hi = -1
    for (let i = from; i < to; i++) {
      const v = c[1][i]
      if (v === null) continue
      if (lo < 0 || v < (c[1][lo] as number)) lo = i
      if (hi < 0 || v > (c[1][hi] as number)) hi = i
    }
    if (lo < 0) continue
    for (const i of lo <= hi ? [lo, hi] : [hi, lo]) {
      if (step.length && step[step.length - 1] === c[0][i] && value[value.length - 1] === c[1][i]) continue
      step.push(c[0][i])
      value.push(c[1][i])
    }
  }
  return { step, value }
}

export class Tracker {
  private readonly tunnel = new Tunnel([new URL(URL_BASE).port || '80'])
  private runs = new Map<string, CRun>()
  private exps = new Map<number, CExp>()
  private cursor = 0
  private head = 0
  private syncedAt: number | null = null
  private error: string | null = null
  private loading: Promise<void> | null = null
  private loaded = false
  private syncing: Promise<void> | null = null
  private lastKick = 0
  private askedAt = 0
  private timer: ReturnType<typeof setInterval> | null = null
  private dirty = new Set<string>()
  private fetchingRun = new Map<string, Promise<CRun | null>>()
  private tree: PlatformTree | null = null
  private treeError: string | null = null
  private treeAsk: Promise<void> | null = null

  private cardSource: (() => Promise<CardSummary[]>) | null = null

  constructor(private readonly platformApi: (path: string) => Promise<unknown>) {}

  useCards(source: () => Promise<CardSummary[]>): void {
    this.cardSource = source
  }

  private async cardOnly(): Promise<(CardSummary & { project: string; track: string })[]> {
    if (!this.cardSource) return []
    const cards = await this.cardSource().catch(() => [] as CardSummary[])
    const linked = new Set<string>()
    for (const r of this.runs.values()) if (r.tags['rs.run_id']) linked.add(r.tags['rs.run_id'])
    return cards
      .filter((c) => c.run_id && !linked.has(c.run_id))
      .map((c) => {
        const effort = c.effort ?? ''
        const t = this.trackOf(effort.toLowerCase().startsWith(`${c.project.toLowerCase()}/`) ? effort : `${c.project}/${effort}`)
        return { ...c, project: t.project, track: t.track, card_project: c.project }
      })
  }

  async endedRuns(sinceMs: number): Promise<{ id: string; name: string; exp: string; status: string; start: number; end: number; steps: [number, number][] }[]> {
    await this.load().catch(() => undefined)
    const out: { id: string; name: string; exp: string; status: string; start: number; end: number; steps: [number, number][] }[] = []
    for (const r of this.runs.values()) {
      if (r.start === null || r.end === null || r.end < sinceMs) continue
      const longest = Object.values(r.metrics).reduce<Cols | null>((a, c) => (!a || c[0].length > a[0].length ? c : a), null)
      const seen = new Map<number, number>()
      if (longest) for (let i = 0; i < longest[0].length; i++) if (!seen.has(longest[0][i])) seen.set(longest[0][i], longest[2][i])
      out.push({ id: r.id, name: r.name, exp: this.exps.get(r.exp)?.name ?? String(r.exp), status: r.status, start: r.start, end: r.end, steps: [...seen].sort((a, b) => a[1] - b[1]) })
    }
    return out
  }

  private stateLoading: Promise<void> | null = null

  private loadState(): Promise<void> {
    this.stateLoading ??= (async () => {
      try {
        const s = JSON.parse(await readFile(join(CACHE(), 'state.json'), 'utf8')) as { cursor: number; head: number; syncedAt: number | null; experiments: CExp[] }
        this.cursor = s.cursor || 0
        this.head = s.head || 0
        this.syncedAt = s.syncedAt ?? null
        for (const e of s.experiments ?? []) if (!this.exps.has(e.id)) this.exps.set(e.id, e)
      } catch {}
    })()
    return this.stateLoading
  }

  private load(): Promise<void> {
    this.loading ??= (async () => {
      const dir = CACHE()
      await this.loadState()
      let names: string[] = []
      try {
        names = (await readdir(join(dir, 'runs'))).filter((n) => n.endsWith('.json'))
      } catch {}
      for (let i = 0; i < names.length; i += 64) {
        await Promise.all(
          names.slice(i, i + 64).map(async (n) => {
            try {
              const r = JSON.parse(await readFile(join(dir, 'runs', n), 'utf8')) as CRun
              if (!this.runs.has(r.id) || this.runs.get(r.id)!.applied < r.applied) this.runs.set(r.id, r)
            } catch {}
          })
        )
      }
      this.loaded = true
    })()
    return this.loading
  }

  private async persist(): Promise<void> {
    const dir = CACHE()
    await mkdir(join(dir, 'runs'), { recursive: true })
    const ids = [...this.dirty]
    this.dirty.clear()
    for (let i = 0; i < ids.length; i += 64)
      await Promise.all(
        ids.slice(i, i + 64).map(async (id) => {
          const r = this.runs.get(id)
          if (!r) return
          const p = join(dir, 'runs', `${id}.json`)
          await writeFile(`${p}.tmp`, JSON.stringify(r))
          await rename(`${p}.tmp`, p)
        })
      )
    const p = join(dir, 'state.json')
    await writeFile(`${p}.tmp`, JSON.stringify({ cursor: this.cursor, head: this.head, syncedAt: this.syncedAt, experiments: [...this.exps.values()] }))
    await rename(`${p}.tmp`, p)
  }

  private async fetchJson(path: string, timeoutMs: number, init?: RequestInit): Promise<unknown> {
    const once = async () => {
      const res = await fetch(`${URL_BASE}${path}`, { ...init, headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(timeoutMs) })
      const text = await res.text()
      let body: unknown
      try {
        body = JSON.parse(text)
      } catch {
        throw new Error(`${res.status} from the tracker: not JSON`)
      }
      if (!res.ok) throw new Error((body as { message?: string })?.message ?? `${res.status} from the tracker`)
      return body
    }
    await this.tunnel.open()
    try {
      return await once()
    } catch (e) {
      const err = e as { cause?: { code?: string }; name?: string; message?: string }
      if (err.cause?.code !== 'ECONNREFUSED' || !this.tunnel.host) throw this.describe(e, timeoutMs)
      this.tunnel.close()
      await this.tunnel.open()
      try {
        return await once()
      } catch (again) {
        throw this.describe(again, timeoutMs)
      }
    }
  }

  private describe(e: unknown, timeoutMs: number): Error {
    const err = e as { cause?: { code?: string }; name?: string; message?: string }
    const where = this.tunnel.host ? `the tracker on ${this.tunnel.host} (${URL_BASE} through the ssh tunnel)` : `the tracker at ${URL_BASE}`
    if (err.cause?.code === 'ECONNREFUSED') return new Error(`nothing answers at ${where}; on devbox: systemctl --user status neurath-tracker`)
    if (err.name === 'TimeoutError') return new Error(`${where} gave no answer within ${Math.round(timeoutMs / 1000)} s`)
    return new Error(err.message ?? String(e))
  }

  sync(): Promise<void> {
    this.syncing ??= (async () => {
      await this.load()
      try {
        for (;;) {
          const d = (await this.fetchJson(`/api/neurath/sync?since=${this.cursor}&limit=${CHUNK}`, 240_000)) as Delta
          const refetch = this.apply(d)
          this.cursor = d.seq
          this.head = d.head
          this.syncedAt = Date.now()
          await this.persist()
          for (const id of refetch) await this.fetchRun(id, true)
          for (const r of [...this.runs.values()]) if (r.tags[REWRITE_TAG] && r.rewrite !== r.tags[REWRITE_TAG]) await this.fetchRun(r.id, true)
          if (!d.more) break
        }
        this.error = null
      } catch (e) {
        this.error = (e as Error).message
      }
    })().finally(() => (this.syncing = null))
    return this.syncing
  }

  private blank(id: string, exp = 0): CRun {
    return { id, exp, name: id.slice(0, 8), status: 'RUNNING', start: null, end: null, lifecycle: 'active', labels: [], user: '', params: {}, tags: {}, metrics: {}, applied: 0 }
  }

  private apply(d: Delta, only?: string): string[] {
    for (const e of d.experiments) this.exps.set(e.id, e)
    const refetch = new Set<string>()
    const touched = new Map<string, CRun>()
    const take = (id: string): CRun | null => {
      const had = touched.get(id)
      if (had) return had
      let r = this.runs.get(id)
      if (!only && r && r.applied >= d.seq) return null
      if (!only && r && r.applied > d.since) {
        refetch.add(id)
        return null
      }
      if (!r) {
        r = this.blank(id)
        this.runs.set(id, r)
      }
      touched.set(id, r)
      return r
    }
    for (const x of d.runs) {
      const r = take(x.id)
      if (!r) continue
      Object.assign(r, { exp: x.exp, name: x.name ?? r.name, status: x.status, start: x.start, end: x.end, lifecycle: x.lifecycle, labels: x.labels ?? [], user: x.user ?? '' })
    }
    for (const [run, k, v] of d.params) {
      const r = take(run)
      if (r) r.params[k] = v
    }
    for (const [run, k, v] of d.tags) {
      const r = take(run)
      if (!r) continue
      if (v === null) delete r.tags[k]
      else r.tags[k] = v
    }
    for (const [run, k] of d.dropped ?? []) {
      const r = take(run)
      if (r) delete r.metrics[k]
    }
    for (const [run, keys] of Object.entries(d.metrics)) {
      const r = take(run)
      if (!r) continue
      for (const [k, [ds, vs, dt]] of Object.entries(keys)) {
        const c = (r.metrics[k] ??= [[], [], []])
        const from = c[0].length
        let s = 0
        let t = 0
        for (let i = 0; i < ds.length; i++) {
          s += ds[i]
          t += dt[i]
          c[0].push(s)
          c[1].push(vs[i])
          c[2].push(t)
        }
        if (SORT_KEYS(c, from)) r.metrics[k] = sortCols(c)
      }
    }
    for (const [id, r] of touched) {
      r.applied = only ? Math.max(r.applied, d.head) : d.seq
      this.dirty.add(id)
    }
    return [...refetch]
  }

  private fetchRun(id: string, replace = false): Promise<CRun | null> {
    const had = this.fetchingRun.get(id)
    if (had) return had
    const p = (async () => {
      const d = (await this.fetchJson(`/api/neurath/sync?since=0&run=${encodeURIComponent(id)}`, 60_000)) as Delta
      if (replace || this.runs.get(id)?.applied === 0) this.runs.delete(id)
      if (replace) this.runs.delete(id)
      this.apply(d, id)
      const got = this.runs.get(id)
      if (got) got.rewrite = got.tags[REWRITE_TAG]
      await this.persist()
      return this.runs.get(id) ?? null
    })().finally(() => this.fetchingRun.delete(id))
    this.fetchingRun.set(id, p)
    return p
  }

  private kick(): void {
    const now = Date.now()
    this.askedAt = now
    if (!this.timer) {
      this.timer = setInterval(() => {
        if (Date.now() - this.askedAt > WARM_FOR_MS) return
        void this.sync()
      }, SYNC_EVERY_MS)
      this.timer.unref?.()
    }
    if (now - this.lastKick < KICK_AFTER_MS) return
    this.lastKick = now
    void this.sync()
    this.askTree()
  }

  private askTree(): void {
    this.treeAsk ??= this.platformApi(TREE_PATH)
      .then(
        (t) => {
          this.tree = t as PlatformTree
          this.treeError = null
        },
        (e: Error) => {
          this.treeError = e.message
        }
      )
      .finally(() => (this.treeAsk = null))
  }

  status(): TrackerStatus {
    let points = 0
    for (const r of this.runs.values()) for (const c of Object.values(r.metrics)) points += c[0].length
    return { url: URL_BASE, tunnel: this.tunnel.host, cursor: this.cursor, head: this.head, syncedAt: this.syncedAt, syncing: !!this.syncing, error: this.error, runs: this.runs.size, points, loaded: this.loaded }
  }

  private trackOf(expName: string): { project: string; track: string } {
    const parts = expName.split('/').filter(Boolean)
    const lower = parts.map((p) => p.toLowerCase())
    let project = lower[0] ?? 'other'
    let rest = parts.slice(1)
    if (project === 'lab' && rest.length) {
      project = `lab-${rest[0].toLowerCase()}`
      rest = rest.slice(1)
    }
    if (!rest.length) return { project: 'other', track: expName }
    const name = rest.join('/')
    const tree = this.tree?.projects?.find((p) => p.key === project)
    if (!tree) return this.tree || !['venture', 'seer'].includes(project) && !project.startsWith('lab-') ? { project: 'other', track: expName } : { project, track: name }
    const keys = (tree.tracks ?? []).map((t) => t.key).sort((a, b) => b.length - a.length)
    const hit = keys.find((k) => name === k || name.startsWith(`${k}-`) || name.startsWith(`${k}/`) || name.startsWith(`${k}_`))
    return { project, track: hit ?? name }
  }

  private platformHidden(): Map<string, string> {
    const out = new Map<string, string>()
    for (const p of this.tree?.projects ?? []) for (const t of p.tracks ?? []) for (const e of t.experiments ?? []) if (e.hidden || e.status === 'invalid' || e.status === 'withdrawn') out.set(String(e.seq), e.hidden || e.status || 'withdrawn')
    return out
  }

  private hiddenOf(r: CRun, withdrawn: Map<string, string>): HiddenReason | null {
    const t = r.tags
    const kind = (t['rs.kind'] ?? t.kind ?? '').toLowerCase()
    const keys = Object.keys(r.metrics)
    const points = keys.reduce((n, k) => n + r.metrics[k][0].length, 0)
    if (r.lifecycle === 'deleted') return 'deleted'
    if ((t['rs.run_id'] ?? '').startsWith('ledger-') || (points > 0 && !Object.keys(r.params).length && keys.every((k) => k.startsWith('summary.')) && (t['rs.predictions'] ?? '[]') === '[]' && !!t['rs.run_id'])) return 'ledger'
    if (['withdrawn', 'invalid'].includes((t['rs.status'] ?? '').toLowerCase()) || (t['rs.experiment'] && withdrawn.has(t['rs.experiment']))) return 'withdrawn'
    if (r.status === 'FAILED' || r.status === 'KILLED') return 'failed'
    if (kind === 'test') return 'test'
    if (kind === 'smoke' || /\bsmoke\b/i.test(`${r.name} ${t['rs.name'] ?? ''}`)) return 'smoke'
    if (!points) return 'empty'
    return null
  }

  private expName(id: number): string {
    return this.exps.get(id)?.name ?? `experiment ${id}`
  }

  async treeView(): Promise<TrackerTree> {
    await this.load()
    this.kick()
    if (!this.tree && this.treeAsk) await Promise.race([this.treeAsk, new Promise((r) => setTimeout(r, TREE_WAIT_MS))])
    const withdrawn = this.platformHidden()
    const byExp = new Map<number, { runs: number; hidden: number; last: number }>()
    for (const r of this.runs.values()) {
      if (r.lifecycle === 'deleted') continue
      const x = byExp.get(r.exp) ?? { runs: 0, hidden: 0, last: 0 }
      x.runs++
      if (this.hiddenOf(r, withdrawn)) x.hidden++
      x.last = Math.max(x.last, r.start ?? 0)
      byExp.set(r.exp, x)
    }
    const projects = new Map<string, TrackerProject>()
    const treeProjects = this.tree?.projects ?? []
    for (const p of treeProjects) projects.set(p.key, { key: p.key, name: p.name, tracks: [] })
    const trackFor = (project: string, key: string): TrackerTrack => {
      let p = projects.get(project)
      if (!p) {
        p = { key: project, name: project === 'other' ? 'Other' : project, tracks: [] }
        projects.set(project, p)
      }
      let t = p.tracks.find((x) => x.key === key)
      if (!t) {
        const src = treeProjects.find((x) => x.key === project)?.tracks?.find((x) => x.key === key)
        const rec = src?.record
        t = {
          key,
          project,
          name: src?.name ?? key,
          status: src?.status ?? null,
          question: src?.question ?? null,
          answer: src?.answer ?? null,
          answerPost: src?.answer_post ?? null,
          record: rec ? { beatsNull: rec.beats_null ?? 0, judged: rec.judged ?? 0, missN: rec.miss_n ?? 0, missBad: rec.miss_bad ?? 0 } : null,
          experiments: [],
          runs: 0,
          hidden: 0,
          last: null
        }
        p.tracks.push(t)
      }
      return t
    }
    for (const p of treeProjects) for (const t of p.tracks ?? []) trackFor(p.key, t.key)
    for (const e of [...this.exps.values()].sort((a, b) => a.id - b.id)) {
      if (e.lifecycle === 'deleted') continue
      const n = byExp.get(e.id)
      const { project, track } = this.trackOf(e.name)
      const t = trackFor(project, track)
      t.experiments.push({ id: e.id, name: e.name, runs: n?.runs ?? 0 })
      t.runs += n?.runs ?? 0
      t.hidden += n?.hidden ?? 0
      if (n?.last) t.last = Math.max(t.last ?? 0, n.last)
    }
    for (const c of await this.cardOnly()) {
      const t = trackFor(c.project, c.track)
      t.runs++
      if (c.started) t.last = Math.max(t.last ?? 0, c.started * 1000)
    }
    const out = [...projects.values()].filter((p) => p.tracks.length)
    const other = out.findIndex((p) => p.key === 'other')
    if (other >= 0) out.push(...out.splice(other, 1))
    return { projects: out, treeError: this.tree ? null : this.treeError, status: this.status() }
  }

  private expsOf(sel: string): Set<number> {
    if (sel.startsWith('exp:')) return new Set([Number(sel.slice(4))])
    const [project, ...rest] = sel.split('/')
    const key = rest.join('/')
    return new Set([...this.exps.values()].filter((e) => { const t = this.trackOf(e.name); return t.project === project && t.track === key }).map((e) => e.id))
  }

  async overview(selection: string, keys?: string[] | null): Promise<TrackerOverview> {
    await this.load()
    this.kick()
    const exps = this.expsOf(String(selection ?? ''))
    const runs = [...this.runs.values()].filter((r) => exps.has(r.exp) && r.lifecycle !== 'deleted')
    const half = runs.length / 2
    const seen = new Map<string, { runs: number; multi: number }>()
    for (const r of runs)
      for (const [k, c] of Object.entries(r.metrics)) {
        const s = seen.get(k) ?? { runs: 0, multi: 0 }
        s.runs++
        if (c[0].length > 1) s.multi++
        seen.set(k, s)
      }
    const metrics = [...seen.entries()]
      .filter(([k]) => !SYSTEM_KEY.test(k) && !CONFIG_META_OR_ID_KEY.test(k))
      .map(([key, s]) => ({ key, runs: s.runs, multi: s.multi * 2 >= s.runs, rank: overviewRank(key) + (s.runs >= half ? 0 : 20) }))
      .sort((a, b) => a.rank - b.rank || b.runs - a.runs || a.key.localeCompare(b.key))
    const auto: string[] = []
    const shape = (k: string) => k.replace(/\d+/g, '#')
    const take = (m?: { key: string }) => m && auto.length < 3 && !auto.some((a) => shape(a) === shape(m.key)) && auto.push(m.key)
    const main = metrics.filter((m) => m.rank < 20 && !SECONDARY_KEY.test(m.key))
    take(main[0])
    take(main.find((m) => /^train[/.]loss/i.test(m.key)))
    for (const m of main) take(m)
    if (!auto.length) take(metrics[0])
    const params = [...new Set(runs.flatMap((r) => Object.keys(r.params)))]
      .filter((k) => !CONFIG_META_OR_ID_KEY.test(k) && !NOT_A_GROUP.test(k))
      .map((key) => {
        const have = runs.filter((r) => r.params[key] !== undefined)
        return { key, values: new Set(have.map((r) => r.params[key])).size, runs: have.length }
      })
      .filter((p) => p.values > 1 && p.values <= 12 && p.values < p.runs)
      .sort((a, b) => b.runs - a.runs || a.values - b.values || a.key.localeCompare(b.key))
      .slice(0, 12)
    const want = (Array.isArray(keys) && keys.length ? keys.map(String) : auto).filter((k) => seen.has(k)).slice(0, 8)
    const out: TrackerOverview['runs'] = {}
    for (const r of runs) {
      const series: Record<string, { step: number[]; value: (number | null)[] }> = {}
      for (const k of want) if (r.metrics[k]) series[k] = downsample(r.metrics[k], OVERVIEW_MAX)
      const ps: Record<string, string> = {}
      for (const p of params) if (r.params[p.key] !== undefined) ps[p.key] = r.params[p.key]
      out[r.id] = { params: ps, series }
    }
    return { metrics: metrics.slice(0, 400).map(({ key, runs, multi }) => ({ key, runs, multi })), auto, params, runs: out }
  }

  async runsView(selection: string, columns?: string[] | null): Promise<TrackerRuns> {
    await this.load()
    this.kick()
    const sel = String(selection ?? '')
    let exps: Set<number>
    let cardRows: TrackerRunRow[] = []
    if (sel.startsWith('exp:')) exps = new Set([Number(sel.slice(4))])
    else {
      const [project, ...rest] = sel.split('/')
      const key = rest.join('/')
      cardRows = (await this.cardOnly())
        .filter((c) => c.project === project && c.track === key)
        .map((c) => ({
          id: `card:${c.run_id}`,
          exp: -1,
          expName: c.effort ?? c.card_project ?? '',
          name: c.title,
          status: c.status.toUpperCase(),
          start: c.started ? c.started * 1000 : null,
          end: null,
          labels: [],
          kind: null,
          platformExp: null,
          post: null,
          commit: null,
          hidden: null,
          points: 0,
          values: {},
          cardOnly: true
        }))
      exps = this.expsOf(sel)
    }
    const withdrawn = this.platformHidden()
    const runs = [...this.runs.values()].filter((r) => exps.has(r.exp) && r.lifecycle !== 'deleted')
    const counts = new Map<string, TrackerColumn>()
    for (const r of runs) {
      for (const k of Object.keys(r.metrics)) {
        const c = counts.get(`m:${k}`) ?? { key: k, kind: 'metric' as const, runs: 0 }
        c.runs++
        counts.set(`m:${k}`, c)
      }
      for (const k of Object.keys(r.params)) {
        const c = counts.get(`p:${k}`) ?? { key: k, kind: 'param' as const, runs: 0 }
        c.runs++
        counts.set(`p:${k}`, c)
      }
    }
    const all = [...counts.values()].sort((a, b) => b.runs - a.runs || a.key.localeCompare(b.key))
    const shown = Array.isArray(columns) && columns.length ? columns.filter((c) => counts.has(c)) : this.defaultColumns(runs, all)
    let hidden = 0
    const rows: TrackerRunRow[] = runs
      .map((r): TrackerRunRow => {
        const h = this.hiddenOf(r, withdrawn)
        if (h) hidden++
        const values: Record<string, number | string | null> = {}
        for (const c of shown) {
          const [kind, key] = [c.slice(0, 1), c.slice(2)]
          if (kind === 'm') {
            const m = r.metrics[key]
            values[c] = m ? (m[1][m[1].length - 1] ?? null) : null
          } else values[c] = r.params[key] ?? null
        }
        const t = r.tags
        return {
          id: r.id,
          exp: r.exp,
          expName: this.expName(r.exp),
          name: t['rs.title'] || r.name,
          status: r.status,
          start: r.start,
          end: r.end,
          labels: r.labels,
          kind: t['rs.kind'] ?? t.kind ?? null,
          platformExp: t['rs.experiment'] ?? null,
          post: postOfTags(t),
          commit: t['rs.commit'] ?? t['mlflow.source.git.commit'] ?? t.git_sha ?? null,
          hidden: h,
          points: Object.values(r.metrics).reduce((n, m) => n + m[0].length, 0),
          values
        }
      })
      .concat(cardRows)
      .sort((a, b) => (b.start ?? 0) - (a.start ?? 0))
    return { rows, hidden, columns: all, shown, status: this.status() }
  }

  private defaultColumns(runs: CRun[], all: TrackerColumn[]): string[] {
    const onUnderHalf = (c: TrackerColumn) => (c.runs * 2 >= runs.length ? 0 : 1)
    const ranked = all
      .filter((c) => c.kind === 'metric' && !CONFIG_META_OR_ID_KEY.test(c.key))
      .map((c, coverageOrder) => ({ c, coverageOrder }))
      .sort((a, b) => onUnderHalf(a.c) - onUnderHalf(b.c) || defaultColumnRank(a.c.key) - defaultColumnRank(b.c.key) || a.coverageOrder - b.coverageOrder)
      .map((x) => x.c)
    const out: string[] = []
    for (const c of ranked) if (out.length < SHOWN_DEFAULT - 1) out.push(`m:${c.key}`)
    const varying = all
      .filter((c) => c.kind === 'param' && !CONFIG_META_OR_ID_KEY.test(c.key))
      .map((c) => ({ c, n: new Set(runs.map((r) => r.params[c.key])).size }))
      .filter((x) => x.n > 1)
      .sort((a, b) => b.c.runs - a.c.runs || a.n - b.n)
    if (varying[0]) out.push(`p:${varying[0].c.key}`)
    return out
  }

  async run(id: string): Promise<TrackerRun> {
    const rid = String(id ?? '').trim()
    if (!/^[0-9a-f]{8,64}$/i.test(rid)) throw new Error(`${rid || 'An empty id'} isn’t a run id`)
    await this.loadState()
    let r = this.runs.get(rid) ?? null
    let cached = true
    if (!r && !this.loaded) {
      try {
        r = JSON.parse(await readFile(join(CACHE(), 'runs', `${rid}.json`), 'utf8')) as CRun
        this.runs.set(rid, r)
      } catch {}
    }
    void this.load()
    this.kick()
    if (!r) {
      cached = false
      r = await this.fetchRun(rid)
      if (!r) throw new Error(`The tracker has no run ${rid}`)
    }
    const t = r.tags
    const exp = this.exps.get(r.exp)
    const placed = exp ? this.trackOf(exp.name) : null
    return {
      id: r.id,
      exp: r.exp,
      expName: this.expName(r.exp),
      track: placed ? { project: placed.project, key: placed.track } : null,
      name: t['rs.title'] || r.name,
      status: r.status,
      start: r.start,
      end: r.end,
      lifecycle: r.lifecycle,
      labels: r.labels,
      user: r.user,
      params: r.params,
      tags: t,
      metrics: Object.entries(r.metrics)
        .map(([key, c]) => ({ key, value: c[1][c[1].length - 1] ?? null, step: c[0][c[0].length - 1] ?? 0, points: c[0].length }))
        .sort((a, b) => a.key.localeCompare(b.key)),
      hidden: this.hiddenOf(r, this.platformHidden()),
      post: postOfTags(t),
      commit: t['rs.commit'] ?? t['mlflow.source.git.commit'] ?? t.git_sha ?? null,
      commitUrl: t['rs.commit_url'] ?? null,
      platformExp: t['rs.experiment'] ?? null,
      cached
    }
  }

  async curves(ids: string[], keys: string[]): Promise<TrackerCurves> {
    const out: TrackerCurves = {}
    for (const id of (Array.isArray(ids) ? ids : []).slice(0, 24)) {
      let r = this.runs.get(String(id))
      if (!r) {
        await this.run(String(id)).catch(() => null)
        r = this.runs.get(String(id))
      }
      if (!r) continue
      const per: Record<string, { step: number[]; value: (number | null)[] }> = {}
      for (const k of (Array.isArray(keys) ? keys : []).slice(0, 200)) if (r.metrics[k]) per[k] = downsample(r.metrics[k])
      out[r.id] = per
    }
    return out
  }

  async curve(runId: string, metric: string): Promise<{ run: string; metric: string; points: { step: number; value: number; at: number }[] }> {
    const run = String(runId ?? '').trim()
    const key = String(metric ?? '').trim()
    if (!run || !key) throw new Error('A run id and a metric key are required')
    const s = (await this.curves([run], [key]))[run]?.[key]
    const points = s ? s.step.map((step, i) => ({ step, value: s.value[i] as number, at: 0 })).filter((p) => Number.isFinite(p.value)) : []
    return { run, metric: key, points }
  }

  async setTitles(map: unknown): Promise<{ set: number; failed: { runId: string; error: string }[] }> {
    if (!map || typeof map !== 'object' || Array.isArray(map)) throw new Error('setTitles takes an object of {runId: title}')
    const entries = Object.entries(map as Record<string, unknown>)
    if (entries.length > 5000) throw new Error(`${entries.length} runs at once; send at most 5000 per call`)
    const failed: { runId: string; error: string }[] = []
    let set = 0
    for (const [raw, t] of entries) {
      const runId = raw.trim()
      const title = typeof t === 'string' ? t.trim().slice(0, 300) : ''
      if (!/^[0-9a-f]{8,64}$/i.test(runId)) failed.push({ runId, error: 'not a run id' })
      else if (!title) failed.push({ runId, error: 'empty title' })
      else {
        try {
          await this.fetchJson('/api/2.0/mlflow/runs/set-tag', 30_000, { method: 'POST', body: JSON.stringify({ run_id: runId, key: 'rs.title', value: title }) })
          set++
        } catch (e) {
          failed.push({ runId, error: e instanceof Error ? e.message : String(e) })
        }
      }
    }
    if (set) await this.syncNow()
    return { set, failed }
  }

  async label(id: string, label: string, on: boolean): Promise<string[]> {
    const body = (await this.fetchJson('/api/neurath/label', 30_000, { method: 'POST', body: JSON.stringify({ run_id: id, label, on: on !== false }) })) as { labels: string[] }
    const r = this.runs.get(id)
    if (r) r.labels = body.labels
    void this.sync()
    return body.labels
  }

  artifacts(id: string, fresh = false): Promise<TrackerArtifacts> {
    const rid = String(id ?? '').trim()
    if (!/^[0-9a-f]{8,64}$/i.test(rid)) return Promise.reject(new Error(`${rid || 'An empty id'} isn’t a run id`))
    return crossHostRead(`tracker.artifacts ${rid}`, 120_000, async () => {
      const body = (await this.fetchJson(`/api/neurath/artifacts?run_id=${rid}`, 30_000)) as TrackerArtifacts
      return { files: body.files ?? [] }
    }, { fresh })
  }

  async logs(id: string, after?: number | null, tail?: number | null): Promise<TrackerLogs> {
    const rid = String(id ?? '').trim()
    if (!/^[0-9a-f]{8,64}$/i.test(rid)) throw new Error(`${rid || 'An empty id'} isn’t a run id`)
    const q = new URLSearchParams({ run_id: rid, limit: String(LOG_PAGE) })
    if (typeof after === 'number' && Number.isFinite(after)) q.set('after', String(Math.floor(after)))
    else q.set('tail', String(Math.max(1, Math.min(LOG_PAGE, Math.floor(Number(tail) || LOG_PAGE)))))
    const body = (await this.fetchJson(`/api/neurath/logs?${q}`, 30_000)) as TrackerLogs
    return { lines: body.lines ?? [], total: body.total ?? 0, last: body.last ?? -1, more: !!body.more }
  }

  async syncNow(): Promise<TrackerStatus> {
    await this.sync()
    this.askTree()
    return this.status()
  }

  async many(ids: string[]): Promise<(TrackerRun | { id: string; error: string })[]> {
    const list = (Array.isArray(ids) ? ids : []).map((x) => String(x).trim()).filter(Boolean).slice(0, 24)
    return Promise.all(list.map((id) => this.run(this.resolve(id)).catch((e: Error) => ({ id, error: e.message }))))
  }

  private resolve(id: string): string {
    if (id.length >= 32 || this.runs.has(id)) return id
    const hits = [...this.runs.keys()].filter((k) => k.startsWith(id.toLowerCase()))
    return hits.length === 1 ? hits[0] : id
  }
}
