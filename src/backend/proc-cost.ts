import { closeSync, createReadStream, openSync, readSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { AWAKE_PROCS, type AwakeCpu, type AwakeHour, type AwakeProc, type ProcCost, type ProcGroup } from '../shared/speed'
import { JOURNAL_DIR, dayOf, readDay } from './journal'
import { sleepSpans } from './sleep'
import { EventTail, firstAtOrAfter, type NeurathEvent } from './events'

export const SAMPLES_FILE = process.env.HARNESS_STACKS_SAMPLES || join(homedir(), 'Library', 'Application Support', 'Stacks', 'samples.jsonl')
const DAY_MS = 24 * 3_600_000
const AFTER_MS = 120_000
const KEEP_MS = 2 * DAY_MS + 3_600_000
const INPUT_KINDS = new Set(['c', 'k', 'o', 's', 'e', 'm', 'r'])
const IN_USE_MS = 60_000
const MIN_AWAKE_MIN = 30
const MIN_MODE_TICKS = 6

type Row = [number, number, string, number, number]
type Tick = { ts: number; groups: Map<string, { cpu: number; rss: number; own?: number }> }

export function attribute(pid: number, rows: Map<number, Row>, roles: { backends: Set<number>; mains: Set<number>; runners: Map<number, string>; helpers?: Map<number, string> }): string | null {
  const self = rows.get(pid)
  const name = self?.[2] ?? ''
  const helper = roles.helpers?.get(pid)
  if (helper) return helper
  let p = pid
  for (let i = 0; i < 40 && p > 1; i++) {
    const chat = roles.runners.get(p)
    if (chat) return `chat:${chat}`
    if (roles.backends.has(p)) return 'backend'
    if (roles.mains.has(p)) {
      if (p === pid) return 'main'
      if (/renderer/i.test(name)) return 'renderer'
      if (/gpu/i.test(name)) return 'gpu'
      if (/helper/i.test(name)) return 'main'
      return 'vite'
    }
    const next = rows.get(p)?.[1]
    if (next === undefined || next === p) break
    p = next
  }
  return /chrom|headless_shell/i.test(name) ? 'headless' : null
}

const LABELS: Record<string, string> = {
  main: 'Electron main',
  renderer: 'Renderer',
  gpu: 'GPU process',
  backend: 'Backend',
  vite: 'Dev preview (Vite, scripts)',
  headless: 'Headless Chrome',
  other: 'Everything else on the Mac'
}

export class ProcCostReader {
  private offset = 0
  private head = ''
  private ticks: Tick[] = []
  private reading: Promise<void> | null = null
  private events: EventTail

  constructor(private file = SAMPLES_FILE, eventsFile?: string) {
    this.events = new EventTail(eventsFile)
  }

  private roles(events: NeurathEvent[]) {
    const backends = new Set<number>()
    const mains = new Set<number>()
    const runners = new Map<number, string>()
    const helpers = new Map<number, string>()
    for (const e of events) {
      if (e.kind === 'electron.helpers') {
        for (const g of ['gpu', 'renderer'] as const) for (const pid of Array.isArray(e[g]) ? (e[g] as unknown[]) : []) if (typeof pid === 'number') helpers.set(pid, g)
      } else if (e.kind === 'backend.start' && typeof e.pid === 'number') {
        backends.add(e.pid)
        if (typeof e.ppid === 'number' && e.ppid > 1) mains.add(e.ppid)
      } else if (e.kind === 'runner.start' && typeof e.pid === 'number' && typeof e.chat === 'string') runners.set(e.pid, e.chat)
    }
    return { backends, mains, runners, helpers }
  }

  private async readOn(): Promise<void> {
    const size = statSync(this.file).size
    const head = firstBytes(this.file)
    if (size < this.offset || head !== this.head) {
      this.offset = 0
      this.ticks = []
      this.head = head
    }
    if (size === this.offset) return
    const roles = this.roles(this.events.read(Date.now() - 2 * DAY_MS))
    const lines = createInterface({ input: createReadStream(this.file, { start: this.offset, end: size - 1 }) })
    let read = this.offset
    for await (const line of lines) {
      const bytes = Buffer.byteLength(line) + 1
      if (read + bytes > size) break
      read += bytes
      let o: { ts?: number; p?: Row[] }
      try {
        o = JSON.parse(line)
      } catch {
        continue
      }
      if (typeof o.ts !== 'number' || !Array.isArray(o.p)) continue
      const rows = new Map<number, Row>(o.p.filter((r) => Array.isArray(r) && r.length >= 5).map((r) => [r[0], r]))
      const groups = new Map<string, { cpu: number; rss: number; own?: number }>()
      for (const r of rows.values()) {
        const g = attribute(r[0], rows, roles) ?? 'other'
        const a = groups.get(g) ?? { cpu: 0, rss: 0 }
        a.cpu += r[3] || 0
        a.rss += r[4] || 0
        if (roles.runners.has(r[0])) a.own = (a.own ?? 0) + (r[4] || 0)
        groups.set(g, a)
      }
      this.ticks.push({ ts: o.ts, groups })
    }
    this.offset = read
    const cut = Date.now() - KEEP_MS
    if (this.ticks.length && this.ticks[0].ts < cut) this.ticks = this.ticks.filter((t) => t.ts >= cut)
  }

  async cost(since: number, titles: Map<string, string> = new Map()): Promise<ProcCost> {
    try {
      this.reading ??= this.readOn().finally(() => (this.reading = null))
      await this.reading
    } catch (e) {
      const missing = (e as NodeJS.ErrnoException).code === 'ENOENT'
      return { file: this.file, error: missing ? 'Stacks writes no per-process samples yet' : (e as Error).message, hours: [], groups: [], restarts: restartCost([], this.events.read(since)) }
    }
    const ticks = this.ticks.filter((t) => t.ts >= since)
    const label = (g: string) => (g.startsWith('chat:') ? `Chat ${titles.get(g.slice(5)) ?? g.slice(5, 13)}` : (LABELS[g] ?? g))
    const byHour = new Map<number, Tick[]>()
    for (const t of ticks) {
      const h = Math.floor(t.ts / 3_600_000) * 3_600_000
      const list = byHour.get(h)
      if (list) list.push(t)
      else byHour.set(h, [t])
    }
    const totals = new Map<string, { cpu: number; rss: number; own?: number }>()
    const hours = [...byHour.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([h, list]) => {
        const cpu: Record<string, number> = {}
        const rssMb: Record<string, number> = {}
        for (const t of list)
          for (const [g, v] of t.groups) {
            const key = g.startsWith('chat:') ? 'chats' : g
            cpu[key] = (cpu[key] ?? 0) + v.cpu / list.length
            rssMb[key] = (rssMb[key] ?? 0) + v.rss / 1048576 / list.length
            const tot = totals.get(g) ?? { cpu: 0, rss: 0 }
            tot.cpu += v.cpu / ticks.length
            tot.rss = Math.max(tot.rss, v.rss)
            if (v.own !== undefined) tot.own = Math.max(tot.own ?? 0, v.own)
            totals.set(g, tot)
          }
        return { hour: new Date(h).toISOString(), ticks: list.length, cpu: round(cpu), rssMb: round(rssMb) }
      })
    const groups: ProcGroup[] = [...totals.entries()]
      .map(([g, v]) => ({ key: g, label: label(g), cpu: Math.round(v.cpu * 10) / 10, peakRssMb: Math.round(v.rss / 1048576), ...(v.own !== undefined ? { runnerRssMb: Math.round(v.own / 1048576) } : {}) }))
      .sort((a, b) => b.cpu - a.cpu)
    return { file: this.file, error: ticks.length ? null : 'No samples in this range', hours, groups, awake: awakeCpu(this.ticks), restarts: restartCost(ticks, this.events.read(since)) }
  }
}

const procOf = (g: string): AwakeProc | null => (g === 'other' ? null : g === 'backend' || g === 'renderer' || g === 'gpu' ? g : 'other')

export function inputTimes(from: number, now = Date.now(), dir = JOURNAL_DIR): number[] {
  const days = new Set<string>()
  for (let t = from; t < now + DAY_MS; t += DAY_MS) days.add(dayOf(Math.min(t, now)))
  return [...days].flatMap((d) => readDay(d, dir)).filter((e) => INPUT_KINDS.has(e.k) && e.t >= from - IN_USE_MS).map((e) => e.t).sort((a, b) => a - b)
}

const pct = (sorted: number[], q: number): number | null => (sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] * 10) / 10 : null)

export function awakeCpu(ticks: Tick[], now = Date.now(), spans: [number, number][] = sleepSpans(now), inputs: number[] = inputTimes(now - KEEP_MS, now)): AwakeCpu {
  const asleep = (ts: number) => spans.some(([a, b]) => ts > a && ts < b)
  let j = 0
  const byHour = new Map<number, { idle: Tick[]; use: Tick[] }>()
  for (const t of ticks) {
    if (t.ts < now - 2 * DAY_MS || asleep(t.ts)) continue
    while (j < inputs.length && inputs[j] <= t.ts - IN_USE_MS) j++
    const use = j < inputs.length && inputs[j] <= t.ts
    const h = Math.floor(t.ts / 3_600_000) * 3_600_000
    const b = byHour.get(h) ?? { idle: [], use: [] }
    b[use ? 'use' : 'idle'].push(t)
    byHour.set(h, b)
  }
  const mode = (list: Tick[]): AwakeHour['idle'] => {
    if (list.length < MIN_MODE_TICKS) return null
    const cpu = Object.fromEntries(AWAKE_PROCS.map((k) => [k, 0])) as Record<AwakeProc, number>
    for (const t of list)
      for (const [g, v] of t.groups) {
        const k = procOf(g)
        if (k) cpu[k] += v.cpu / list.length
      }
    for (const k of AWAKE_PROCS) cpu[k] = Math.round(cpu[k] * 10) / 10
    return { ticks: list.length, cpu, total: Math.round(AWAKE_PROCS.reduce((a, k) => a + cpu[k], 0) * 10) / 10 }
  }
  const hours: AwakeHour[] = []
  for (const [h, b] of [...byHour.entries()].sort((x, y) => x[0] - y[0])) {
    const end = Math.min(h + 3_600_000, now)
    let slept = 0
    for (const [a, z] of spans) slept += Math.max(0, Math.min(end, z) - Math.max(h, a))
    const awakeMin = Math.round((end - h - slept) / 60_000)
    if (awakeMin < MIN_AWAKE_MIN || end < h + 3_600_000) continue
    hours.push({ hour: new Date(h).toISOString(), awakeMin, idle: mode(b.idle), use: mode(b.use) })
  }
  const stat = (m: 'idle' | 'use') => {
    const hs = hours.map((h) => h[m]).filter((x): x is NonNullable<AwakeHour['idle']> => !!x)
    const col = (f: (x: NonNullable<AwakeHour['idle']>) => number) => hs.map(f).sort((a, b) => a - b)
    const keys = [...AWAKE_PROCS, 'total'] as const
    const series = Object.fromEntries(keys.map((k) => [k, col((x) => (k === 'total' ? x.total : x.cpu[k]))]))
    return { hours: hs.length, median: Object.fromEntries(keys.map((k) => [k, pct(series[k], 0.5)])), p90: Object.fromEntries(keys.map((k) => [k, pct(series[k], 0.9)])) } as AwakeCpu['stats']['idle']
  }
  return { windowH: 48, hours, stats: { idle: stat('idle'), use: stat('use') } }
}

function firstBytes(file: string): string {
  const fd = openSync(file, 'r')
  try {
    const b = Buffer.alloc(32)
    const s = b.subarray(0, readSync(fd, b, 0, 32, 0)).toString('utf8')
    return s.length === 32 || s.includes('\n') ? s.split('\n')[0] : ''
  } finally {
    closeSync(fd)
  }
}

const round = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * 10) / 10]))

function chatCpuPrefix(ticks: Tick[]): Float64Array {
  const sums = new Float64Array(ticks.length + 1)
  for (let i = 0; i < ticks.length; i++) {
    const t = ticks[i]
    const dt = Math.min(30_000, (ticks[i + 1]?.ts ?? t.ts + 10_000) - t.ts) / 1000
    let s = 0
    for (const [g, v] of t.groups) if (g.startsWith('chat:')) s += (v.cpu / 100) * dt
    sums[i + 1] = sums[i] + s
  }
  return sums
}

const lastBefore = (list: NeurathEvent[], ts: number): NeurathEvent | undefined => list[firstAtOrAfter(list, ts + 1) - 1]

export function restartsPerHour(starts: number[], now = Date.now()): { hour: string; n: number }[] {
  const HOUR = 3_600_000
  const first = Math.max(Math.floor(Math.min(...starts, now) / HOUR), Math.floor(now / HOUR) - 23)
  const out: { hour: string; n: number }[] = []
  for (let h = first; h <= Math.floor(now / HOUR); h++) out.push({ hour: new Date(h * HOUR).toISOString(), n: starts.filter((t) => Math.floor(t / HOUR) === h).length })
  return out
}

function restartCost(ticks: Tick[], events: NeurathEvent[], now = Date.now()): ProcCost['restarts'] {
  const starts = events.filter((e) => e.kind === 'backend.start')
  if (!starts.length) return null
  const restarts = events.filter((e) => e.kind === 'backend.restart')
  const backendBatches = events.filter((e) => e.kind === 'live.batch' && Array.isArray(e.backend) && e.backend.length)
  const runnerStarts = events.filter((e) => e.kind === 'runner.start')
  const sums = chatCpuPrefix(ticks)
  const chatCpuSeconds = (from: number, to: number) => sums[firstAtOrAfter(ticks, to)] - sums[firstAtOrAfter(ticks, from)]
  const lastTick = ticks.reduce((m, t) => Math.max(m, t.ts), -Infinity)
  const list = starts.map((s) => {
    const r = lastBefore(restarts, s.ts)
    const gated = r && r.ts > s.ts - 45_000 ? r : undefined
    const b = gated ? undefined : lastBefore(backendBatches, s.ts)
    const batch = b && b.ts > s.ts - 30_000 ? b : undefined
    const justBefore = ticks[firstAtOrAfter(ticks, s.ts - AFTER_MS)]
    const covered = !!justBefore && justBefore.ts < s.ts && lastTick > s.ts + AFTER_MS / 2
    const cause = gated
      ? { task: (Array.isArray(gated.tasks) ? (gated.tasks as string[]) : []).join(', '), host: null, files: (Array.isArray(gated.files) ? (gated.files as string[]) : []).slice(0, 5), kind: String(gated.cause ?? 'live') }
      : batch
        ? { task: String(batch.task ?? ''), host: (batch.host as string | null) ?? null, files: (batch.backend as string[]).slice(0, 5), kind: 'live' }
        : null
    return {
      at: new Date(s.ts).toISOString(),
      cause,
      runners: firstAtOrAfter(runnerStarts, s.ts + AFTER_MS) - firstAtOrAfter(runnerStarts, s.ts),
      chatCpuS: covered ? Math.round(chatCpuSeconds(s.ts, s.ts + AFTER_MS) - chatCpuSeconds(s.ts - AFTER_MS, s.ts)) : null
    }
  })
  const costs = list.map((r) => r.chatCpuS).filter((c): c is number => c !== null)
  const sorted = [...costs].sort((a, b) => a - b)
  let batches = 0
  let browserRuns = 0
  for (const e of events) {
    if (e.kind === 'live.batch') batches++
    else if (e.kind === 'browser.run') browserRuns++
  }
  return {
    count: list.length,
    mirrored: list.filter((r) => r.cause).length,
    medianChatCpuS: sorted.length ? sorted[Math.floor(sorted.length / 2)] : null,
    batches,
    browserRuns,
    lastHour: starts.filter((s) => s.ts > now - 3_600_000).length,
    perHour: restartsPerHour(starts.map((s) => s.ts), now),
    recent: list.slice(-10).reverse()
  }
}
