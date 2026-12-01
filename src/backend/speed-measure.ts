import { execFile } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { HOP_LABEL, mergeTraces, type SendHop, type SendTrace, type SendTraceLine } from '../shared/send-trace'
import {
  LINK_PATHS,
  RAM_GROUPS,
  RAM_LABEL,
  SEND_STEPS,
  type LinkOutage,
  type LinkProbe,
  type LinkStat,
  type LinkView,
  type MeasureSample,
  type MeasureView,
  type MethodRow,
  type MethodsView,
  type RamGroup,
  type RamRow,
  type RamView,
  type SendStep,
  type SendsQuery,
  type SendsView,
  type SlowSend
} from '../shared/speed-measure'
import { store } from './tracer'

const HOUR = 3_600_000
const TICK_MS = Number(process.env.HARNESS_MEASURE_TICK_MS) || 30_000
const MAX_BYTES = 8 * 1024 * 1024
const KEEP_MS = 48 * HOUR
const AWAKE_SAMPLES = 60
const PROBE_MS = 10_000
const WAITS = /Wait$|\.wait$|^poll\.wait|^wsl\.watch$/

export const pctl = (sorted: number[], q: number): number | null => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))] : null)
const r1 = (x: number) => Math.round(x * 10) / 10
const hourOf = (t: number) => new Date(Math.floor(t / HOUR) * HOUR).toISOString()
const sortNum = (a: number[]) => a.sort((x, y) => x - y)

export function parseSince(v: unknown, fallbackMs = HOUR, now = Date.now()): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v > 1e11 ? v : now - v
  if (typeof v === 'string') {
    const m = /^(\d+(?:\.\d+)?)\s*(m|h|d)$/.exec(v.trim())
    if (m) return now - Number(m[1]) * (m[2] === 'm' ? 60_000 : m[2] === 'h' ? HOUR : 24 * HOUR)
    const t = Date.parse(v)
    if (Number.isFinite(t)) return t
  }
  return now - fallbackMs
}

export function cpuSeconds(s: string): number {
  const [d, rest] = s.includes('-') ? s.split('-') : ['0', s]
  const parts = rest.split(':').map(Number).reverse()
  return Number(d) * 86_400 + (parts[0] || 0) + (parts[1] || 0) * 60 + (parts[2] || 0) * 3600
}

export type Proc = { pid: number; ppid: number; kb: number; cpuS: number; args: string }

export function parsePs(text: string): Proc[] {
  const out: Proc[] = []
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line)
    if (m) out.push({ pid: Number(m[1]), ppid: Number(m[2]), kb: Number(m[3]), cpuS: cpuSeconds(m[4]), args: m[5] })
  }
  return out
}

const helperGroup = (args: string): RamGroup => (/--type=renderer\b/.test(args) ? 'renderer' : /--type=gpu-process\b/.test(args) ? 'gpu' : /--type=utility\b/.test(args) && /network/i.test(args) ? 'network' : 'utility')

export function groupProcs(procs: Proc[], self: number, main: number | null): Map<number, RamGroup> {
  const kids = new Map<number, number[]>()
  const byPid = new Map(procs.map((p) => [p.pid, p]))
  for (const p of procs) {
    const list = kids.get(p.ppid)
    if (list) list.push(p.pid)
    else kids.set(p.ppid, [p.pid])
  }
  const out = new Map<number, RamGroup>()
  const walk = (root: number, g: (pid: number) => RamGroup) => {
    const stack = [root]
    while (stack.length) {
      const pid = stack.pop()!
      if (out.has(pid) || !byPid.has(pid)) continue
      out.set(pid, g(pid))
      stack.push(...(kids.get(pid) ?? []))
    }
  }
  walk(self, (pid) => (pid === self ? 'backend' : 'chats'))
  if (main && main !== self) walk(main, (pid) => (pid === main ? 'main' : helperGroup(byPid.get(pid)?.args ?? '')))
  return out
}

const listProcs = (): Promise<Proc[]> =>
  new Promise((done, fail) =>
    execFile('ps', ['-A', '-ww', '-o', 'pid=,ppid=,rss=,time=,args='], { maxBuffer: 16 * 1024 * 1024, timeout: 10_000 }, (e, out) => (e ? fail(e) : done(parsePs(out))))
  )

export async function timedProbe(p: string, call: () => Promise<unknown>, via?: string): Promise<LinkProbe> {
  const t = Date.now()
  let timer: NodeJS.Timeout | undefined
  try {
    await Promise.race([call(), new Promise((_, no) => (timer = setTimeout(() => no(new Error(`no answer in ${PROBE_MS / 1000} s`)), PROBE_MS)))])
    return { p, ok: true, ms: Date.now() - t, ...(via ? { via } : {}) }
  } catch (e) {
    return { p, ok: false, ms: Date.now() - t, err: (e as Error).message.slice(0, 120), ...(via ? { via } : {}) }
  } finally {
    clearTimeout(timer)
  }
}

export interface MeterDeps {
  dir: string
  host: string
  main: number | null
  probes: () => Promise<LinkProbe[]>
  onHelpers?: (pids: Record<string, number[]>) => void
}

export class SpeedMeter {
  private samples: MeasureSample[] = []
  private prev = new Map<number, number>()
  private prevT = 0
  private busy = false
  private helpersKey = ''
  readonly file: string

  constructor(private d: MeterDeps) {
    this.file = join(d.dir, `measure-${d.host}.jsonl`)
    this.load()
  }

  private load(): void {
    const cut = Date.now() - KEEP_MS
    for (const f of [`${this.file}.1`, this.file]) {
      let text = ''
      try {
        text = readFileSync(f, 'utf8')
      } catch {
        continue
      }
      for (const line of text.split('\n')) {
        if (!line) continue
        try {
          const s = JSON.parse(line) as MeasureSample
          if (typeof s.t === 'number' && s.t >= cut) this.samples.push(s)
        } catch {
          continue
        }
      }
    }
  }

  start(): void {
    setTimeout(() => void this.tick(), 15_000).unref()
    setInterval(() => void this.tick(), TICK_MS).unref()
  }

  async tick(): Promise<MeasureSample | null> {
    if (this.busy) return null
    this.busy = true
    try {
      const [procs, link] = await Promise.all([listProcs().catch(() => null), this.d.probes().catch((e: unknown): LinkProbe[] => [{ p: 'probe', ok: false, err: String((e as Error)?.stack ?? e).slice(0, 300) }])])
      const t = Date.now()
      const s: MeasureSample = { t, h: this.d.host, rss: {}, link }
      if (procs) {
        const groups = groupProcs(procs, process.pid, this.d.main)
        const cpu: Partial<Record<RamGroup, number>> = {}
        const dt = this.prevT ? (t - this.prevT) / 1000 : 0
        const seen = new Map<number, number>()
        for (const p of procs) {
          const g = groups.get(p.pid)
          if (!g) continue
          seen.set(p.pid, p.cpuS)
          s.rss[g] = (s.rss[g] ?? 0) + p.kb / 1024
          if (dt > 0) cpu[g] = (cpu[g] ?? 0) + (Math.max(0, p.cpuS - (this.prev.get(p.pid) ?? 0)) / dt) * 100
        }
        for (const k of Object.keys(s.rss) as RamGroup[]) s.rss[k] = Math.round(s.rss[k]!)
        const helpers: Record<string, number[]> = { gpu: [], renderer: [], network: [] }
        for (const [pid, g] of groups) helpers[g]?.push(pid)
        const key = JSON.stringify(helpers)
        if (this.d.onHelpers && this.d.main && key !== this.helpersKey) {
          this.helpersKey = key
          this.d.onHelpers(helpers)
        }
        if (dt > 0) s.cpu = Object.fromEntries(Object.entries(cpu).map(([k, v]) => [k, r1(v)]))
        this.prev = seen
        this.prevT = t
      }
      this.samples.push(s)
      if (this.samples[0] && this.samples[0].t < t - KEEP_MS) this.samples = this.samples.filter((x) => x.t >= t - KEEP_MS)
      try {
        mkdirSync(this.d.dir, { recursive: true })
        if ((statSafe(this.file) ?? 0) > MAX_BYTES) renameSync(this.file, `${this.file}.1`)
        appendFileSync(this.file, `${JSON.stringify(s)}\n`)
      } catch (e) {
        console.error('speed measure:', (e as Error).message)
      }
      return s
    } finally {
      this.busy = false
    }
  }

  since(since: number): MeasureSample[] {
    return this.samples.filter((s) => s.t >= since)
  }
}

const statSafe = (f: string): number | null => {
  try {
    return statSync(f).size
  } catch {
    return null
  }
}

export function ramRows(samples: MeasureSample[]): { rows: RamRow[]; awakeHours: Record<string, number> } {
  const byHost = new Map<string, Map<string, MeasureSample[]>>()
  for (const s of samples) {
    const hosts = byHost.get(s.h) ?? new Map<string, MeasureSample[]>()
    byHost.set(s.h, hosts)
    const h = hourOf(s.t)
    const list = hosts.get(h)
    if (list) list.push(s)
    else hosts.set(h, [s])
  }
  const rows: RamRow[] = []
  const awakeHours: Record<string, number> = {}
  for (const [host, hours] of byHost) {
    const awake = [...hours.entries()].filter(([, l]) => l.length >= AWAKE_SAMPLES).sort((a, b) => a[0].localeCompare(b[0]))
    awakeHours[host] = awake.length
    for (const group of RAM_GROUPS) {
      const all: number[] = []
      const cpus: number[] = []
      const hs = awake
        .map(([hour, list]) => {
          const mb = sortNum(list.map((s) => s.rss[group]).filter((v): v is number => typeof v === 'number'))
          const cpu = list.map((s) => s.cpu?.[group]).filter((v): v is number => typeof v === 'number')
          all.push(...mb)
          cpus.push(...cpu)
          return { hour, n: mb.length, medianMb: pctl(mb, 0.5) ?? 0, peakMb: mb[mb.length - 1] ?? 0, cpu: cpu.length ? r1(cpu.reduce((a, b) => a + b, 0) / cpu.length) : null }
        })
        .filter((h) => h.n)
      if (!all.length) continue
      sortNum(all)
      rows.push({ host, group, label: RAM_LABEL[group], medianMb: pctl(all, 0.5) ?? 0, peakMb: all[all.length - 1], cpu: cpus.length ? r1(cpus.reduce((a, b) => a + b, 0) / cpus.length) : null, hours: hs })
    }
  }
  return { rows, awakeHours }
}

type ProbeAt = LinkProbe & { t: number; h: string }

function stat(list: ProbeAt[], path: string, host: string): LinkStat {
  const ms = sortNum(list.filter((x) => x.ok && typeof x.ms === 'number').map((x) => x.ms!))
  const fails = list.filter((x) => !x.ok).length
  const vias = new Map<string, number>()
  for (const x of list) if (x.via) vias.set(x.via, (vias.get(x.via) ?? 0) + 1)
  const via = [...vias.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  return { path, host, about: LINK_PATHS[path] ?? path, n: list.length, p50: pctl(ms, 0.5), p90: pctl(ms, 0.9), loss: list.length ? r1((fails / list.length) * 100) : 0, ...(via ? { via } : {}) }
}

export function linkParts(samples: MeasureSample[]): Pick<LinkView, 'paths' | 'hours' | 'outages'> {
  const byKey = new Map<string, ProbeAt[]>()
  for (const s of samples)
    for (const p of s.link ?? []) {
      const key = `${s.h}\0${p.p}`
      const list = byKey.get(key)
      const at = { ...p, t: s.t, h: s.h }
      if (list) list.push(at)
      else byKey.set(key, [at])
    }
  const paths: LinkStat[] = []
  const hours: LinkView['hours'] = []
  const outages: LinkOutage[] = []
  for (const [key, list] of byKey) {
    const [host, path] = key.split('\0')
    paths.push(stat(list, path, host))
    const byHour = new Map<string, ProbeAt[]>()
    for (const x of list) {
      const h = hourOf(x.t)
      const l = byHour.get(h)
      if (l) l.push(x)
      else byHour.set(h, [x])
    }
    for (const [hour, l] of byHour) hours.push({ hour, ...stat(l, path, host) })
    let run: ProbeAt[] = []
    const close = (next?: ProbeAt) => {
      if (run.length >= 2) outages.push({ path, host, from: new Date(run[0].t).toISOString(), to: new Date(next?.t ?? run[run.length - 1].t).toISOString(), probes: run.length, why: run[0].err ?? 'failed' })
      run = []
    }
    for (const x of list) {
      if (!x.ok) run.push(x)
      else close(x)
    }
    close()
  }
  hours.sort((a, b) => a.hour.localeCompare(b.hour) || a.path.localeCompare(b.path))
  outages.sort((a, b) => b.from.localeCompare(a.from))
  return { paths, hours, outages }
}

export function methodParts(sinceMs: number, untilMs: number, host: string): Pick<MethodsView, 'top' | 'hours'> {
  const all = new Map<string, number[]>()
  const byHour = new Map<string, Map<string, number[]>>()
  for (const r of store.scan(sinceMs * 1000, untilMs * 1000)) {
    if (r.kind !== 'rpc' || WAITS.test(r.name) || r.start < sinceMs * 1000) continue
    const ms = r.dur / 1000
    const a = all.get(r.name)
    if (a) a.push(ms)
    else all.set(r.name, [ms])
    const h = hourOf(r.start / 1000)
    const hm = byHour.get(h) ?? new Map<string, number[]>()
    byHour.set(h, hm)
    const l = hm.get(r.name)
    if (l) l.push(ms)
    else hm.set(r.name, [ms])
  }
  const rows = (m: Map<string, number[]>): MethodRow[] =>
    [...m.entries()]
      .filter(([, d]) => d.length >= 3)
      .map(([name, d]) => {
        sortNum(d)
        return { host, name, n: d.length, p50: r1(pctl(d, 0.5)!), p90: r1(pctl(d, 0.9)!), max: r1(d[d.length - 1]) }
      })
      .sort((a, b) => b.p90 - a.p90)
      .slice(0, 10)
  return { top: rows(all), hours: [...byHour.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([hour, m]) => ({ hour, rows: rows(m) })) }
}

export function mergeMethods(parts: Pick<MethodsView, 'top' | 'hours'>[], since: number): MethodsView {
  const hours = new Map<string, MethodRow[]>()
  for (const p of parts) for (const h of p.hours) hours.set(h.hour, [...(hours.get(h.hour) ?? []), ...h.rows])
  return {
    since: new Date(since).toISOString(),
    top: parts
      .flatMap((p) => p.top)
      .sort((a, b) => b.p90 - a.p90)
      .slice(0, 10),
    hours: [...hours.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([hour, rows]) => ({ hour, rows: rows.sort((a, b) => b.p90 - a.p90).slice(0, 10) })),
    note: 'Backend call time (rpc spans) by method, both backends; methods that wait by design (…Wait, poll.wait, wsl.watch) are left out, and polls that answered "unchanged" in under 10 ms are not kept as spans, so poll p50s read high. Top: p90, with ≥ 3 calls.'
  }
}

const onHost = (t: SendTrace, host: string) => (host === 'mac' ? !t.home && t.hops.every((h) => h.w === 'mac' || h.w === 'window') : t.home === host || t.hops.some((h) => h.w === host))

export function sendsView(lines: SendTraceLine[], q: { since: number; chat?: string | null; host?: string | null }): SendsView {
  const chat = q.chat || null
  const host = q.host || null
  const traces = mergeTraces(lines).filter((t) => t.at >= q.since && (!chat || t.chat.startsWith(chat)) && (!host || onHost(t, host)))
  const at = new Map<SendHop, number[]>()
  const gap = new Map<SendHop, number[]>()
  const slowest: SlowSend[] = []
  for (const t of traces) {
    let before = t.at
    let worst: { k: SendHop; ms: number } | null = null
    for (const k of SEND_STEPS) {
      const h = t.hops.find((x) => x.k === k)
      if (!h) continue
      const g = Math.max(0, h.at - before)
      ;(at.get(k) ?? at.set(k, []).get(k)!).push(h.at - t.at)
      ;(gap.get(k) ?? gap.set(k, []).get(k)!).push(g)
      if (k !== 'done' && (!worst || g > worst.ms)) worst = { k, ms: g }
      before = Math.max(before, h.at)
    }
    const end = (['token', 'stdin', 'picked', 'queued', 'away', 'mac'] as SendHop[]).map((k) => t.hops.find((x) => x.k === k)).find(Boolean)
    if (end) slowest.push({ nonce: t.nonce, chat: t.chat, ...(t.text ? { text: t.text } : {}), ...(t.home ? { home: t.home } : {}), at: new Date(t.at).toISOString(), ms: end.at - t.at, to: end.k, slowStep: worst })
  }
  const steps: SendStep[] = SEND_STEPS.filter((k) => at.has(k)).map((k) => {
    const a = sortNum(at.get(k)!)
    const g = sortNum(gap.get(k)!)
    return { k, n: a.length, atP50: pctl(a, 0.5)!, atP90: pctl(a, 0.9)!, gapP50: pctl(g, 0.5)!, gapP90: pctl(g, 0.9)! }
  })
  return {
    since: new Date(q.since).toISOString(),
    chat,
    host,
    n: traces.length,
    steps,
    slowest: slowest.sort((a, b) => b.ms - a.ms).slice(0, 10),
    note: 'Each step: ms since Enter (at) and ms it added after every earlier step (gap); devbox clocks are shifted onto the Mac’s by the relay round trip. Slowest: Enter to Claude’s first output (or the last step reached).'
  }
}

export type MeasurePart = 'lines' | 'ram' | 'link' | 'methods'

export interface LocalMeasure {
  host: string
  lines?: SendTraceLine[]
  ram?: ReturnType<typeof ramRows>
  link?: ReturnType<typeof linkParts>
  methods?: Pick<MethodsView, 'top' | 'hours'>
}

export function measureLocal(meter: SpeedMeter | null, host: string, since: number, parts: MeasurePart[], linesSince: (since: number) => SendTraceLine[]): LocalMeasure {
  const samples = parts.includes('ram') || parts.includes('link') ? (meter?.since(since) ?? []) : []
  return {
    host,
    ...(parts.includes('lines') ? { lines: linesSince(since) } : {}),
    ...(parts.includes('ram') ? { ram: ramRows(samples) } : {}),
    ...(parts.includes('link') ? { link: linkParts(samples) } : {}),
    ...(parts.includes('methods') ? { methods: methodParts(since, Date.now(), host) } : {})
  }
}

export interface HubDeps {
  local: (since: number, parts: MeasurePart[]) => LocalMeasure
  remote: () => string | null
  fromAway: (since: number, parts: MeasurePart[]) => Promise<LocalMeasure | null>
  incidents: (since: number) => { at: string; open: boolean; what: string }[]
}

const FRESH_MS = 30_000

export class MeasureHub {
  private cache = new Map<string, { at: number; v: Promise<LocalMeasure[]> }>()
  latest: MeasureView | null = null

  constructor(private d: HubDeps) {}

  private gather(since: number, parts: MeasurePart[]): Promise<LocalMeasure[]> {
    const key = `${parts.join(',')}:${Math.round(since / 60_000)}`
    const hit = this.cache.get(key)
    if (hit && Date.now() - hit.at < FRESH_MS) return hit.v
    const v = (async () => {
      const here = this.d.local(since, parts)
      const there = this.d.remote() ? await this.d.fromAway(since, parts).catch(() => null) : null
      return there ? [here, there] : [here]
    })()
    this.cache.set(key, { at: Date.now(), v })
    if (this.cache.size > 20) this.cache.delete(this.cache.keys().next().value!)
    v.catch(() => this.cache.delete(key))
    return v
  }

  async sends(q: SendsQuery = {}): Promise<SendsView> {
    const since = parseSince(q?.since)
    const all = await this.gather(since, ['lines'])
    return sendsView(
      all.flatMap((m) => m.lines ?? []),
      { since, chat: typeof q?.chat === 'string' ? q.chat : null, host: typeof q?.host === 'string' ? q.host : null }
    )
  }

  async lines(since: number): Promise<SendTraceLine[]> {
    return (await this.gather(since, ['lines'])).flatMap((m) => m.lines ?? [])
  }

  async link(q: { since?: number | string } = {}): Promise<LinkView> {
    const since = parseSince(q?.since)
    const all = await this.gather(since, ['link'])
    const parts = all.map((m) => m.link).filter((x): x is NonNullable<typeof x> => !!x)
    return {
      since: new Date(since).toISOString(),
      paths: parts.flatMap((p) => p.paths),
      hours: parts.flatMap((p) => p.hours).sort((a, b) => a.hour.localeCompare(b.hour) || a.path.localeCompare(b.path)),
      outages: parts.flatMap((p) => p.outages).sort((a, b) => b.from.localeCompare(a.from)),
      macFromAway: this.d.incidents(since)
    }
  }

  async ram(q: { since?: number | string } = {}): Promise<RamView> {
    const since = parseSince(q?.since)
    const all = await this.gather(since, ['ram'])
    return {
      since: new Date(since).toISOString(),
      awakeHours: Object.assign({}, ...all.map((m) => m.ram?.awakeHours ?? {})),
      rows: all.flatMap((m) => m.ram?.rows ?? []),
      note: 'RSS per process group, sampled every 30 s by each backend with ps (full command line, so the GPU helper is told apart by --type=gpu-process); an awake hour has ≥ 30 min of samples (the Mac backend sleeps with the Mac) and only awake hours count. Chromium processes share pages, so a sum over groups overstates the total. CPU: % of one core from ps cputime between samples.'
    }
  }

  async methods(q: { since?: number | string } = {}): Promise<MethodsView> {
    const since = parseSince(q?.since)
    const all = await this.gather(since, ['methods'])
    return mergeMethods(
      all.map((m) => m.methods).filter((x): x is NonNullable<typeof x> => !!x),
      since
    )
  }

  async view(q: { since?: number | string } = {}): Promise<MeasureView> {
    const since = parseSince(q?.since)
    const hosts = ['mac', this.d.remote()].filter((h): h is string => !!h)
    const [sends, link, ram, methods] = await Promise.all([Promise.all(hosts.map((host) => this.sends({ since, host }))), this.link({ since }), this.ram({ since }), this.methods({ since })])
    const v = { at: new Date().toISOString(), sends, link, ram, methods }
    this.latest = v
    return v
  }
}

const ms = (v: number | null | undefined) => (v == null ? 'n/a' : v >= 10_000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`)

export function measureText(v: MeasureView | null): string {
  if (!v) return '## Sends, link, RAM and backend methods\n\nNot measured yet (the samplers start 15 s after a backend starts).\n'
  const out: string[] = []
  out.push(`## Sends from end to end (since ${v.sends[0]?.since.slice(0, 16) ?? '?'}Z)`, '')
  if (!v.sends.some((s) => s.n)) out.push('No sends in this range.')
  for (const s of v.sends.filter((x) => x.n)) {
    out.push(`To ${s.host === 'mac' ? 'Mac' : (s.host ?? 'all')} chats: ${s.n} sends. Step: p50/p90 since Enter, p50/p90 it added.`)
    for (const st of s.steps) out.push(`- ${st.k} (${HOP_LABEL[st.k]}): ${ms(st.atP50)}/${ms(st.atP90)}, +${ms(st.gapP50)}/+${ms(st.gapP90)} (n ${st.n})`)
    for (const x of s.slowest.slice(0, 3)) out.push(`- slow: ${x.at.slice(11, 19)} ${x.chat.slice(0, 8)} ${ms(x.ms)} to ${x.to}${x.slowStep ? `, most in ${x.slowStep.k} (+${ms(x.slowStep.ms)})` : ''}${x.text ? ` "${x.text.replace(/\s+/g, ' ').slice(0, 40)}"` : ''}`)
    out.push('')
  }
  out.push(`## Link (since ${v.link.since.slice(0, 16)}Z, a probe every 30 s)`, '')
  if (!v.link.paths.length) out.push('No probes yet.')
  for (const p of v.link.paths) out.push(`- ${p.host} ${p.path} (${p.about}${p.via ? `; mostly ${p.via}` : ''}): p50 ${ms(p.p50)}, p90 ${ms(p.p90)}, loss ${p.loss}% of ${p.n}`)
  const hrs = v.link.hours.slice(-24)
  if (hrs.length) out.push('By hour:', ...hrs.map((h) => `- ${h.hour.slice(5, 13)}h ${h.host} ${h.path}: ${ms(h.p50)}/${ms(h.p90)}, loss ${h.loss}% of ${h.n}`))
  out.push(`Outages (≥ 2 failed probes in a row): ${v.link.outages.length ? '' : 'none'}`, ...v.link.outages.slice(0, 10).map((o) => `- ${o.from.slice(11, 19)}–${o.to.slice(11, 19)} ${o.host} ${o.path}: ${o.probes} probes, ${o.why}`))
  out.push(`link.macFromAway incidents: ${v.link.macFromAway.length ? '' : 'none'}`, ...v.link.macFromAway.slice(0, 10).map((m) => `- ${m.at.slice(5, 19)}${m.open ? ' (open)' : ''}: ${m.what}`), '')
  out.push(`## RAM per process (since ${v.ram.since.slice(0, 16)}Z; awake hours: ${Object.entries(v.ram.awakeHours).map(([h, n]) => `${h} ${n}`).join(', ') || 'none'})`, '', v.ram.note)
  for (const r of v.ram.rows) out.push(`- ${r.host} ${r.label}: median ${r.medianMb} MB, peak ${r.peakMb} MB${r.cpu !== null ? `, CPU ${r.cpu}%` : ''}; by hour ${r.hours.slice(-6).map((h) => `${h.hour.slice(11, 13)}h ${h.medianMb}/${h.peakMb}`).join(', ')}`)
  out.push('', `## Backend methods (since ${v.methods.since.slice(0, 16)}Z)`, '', v.methods.note)
  for (const m of v.methods.top) out.push(`- ${m.host} ${m.name}: p50 ${ms(m.p50)}, p90 ${ms(m.p90)}, max ${ms(m.max)} (n ${m.n})`)
  const last = v.methods.hours.slice(-3)
  for (const h of last) out.push(`- ${h.hour.slice(5, 13)}h: ${h.rows.slice(0, 5).map((m) => `${m.host} ${m.name} ${ms(m.p90)}`).join(', ')}`)
  return `${out.join('\n')}\n`
}
