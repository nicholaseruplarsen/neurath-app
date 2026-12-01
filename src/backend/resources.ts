import { execFile } from 'node:child_process'
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, unlinkSync, writeFileSync, writeSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir, cpus, hostname, loadavg } from 'node:os'
import { basename, join } from 'node:path'
import type { ProcGroup, ResourcesView, SessionLoad } from '../shared/resources'
import type { Trajectory, TrajectoryResources } from '../shared/trajectory'
import { idleSlowed } from './window-idle'

const TOP = 4
const OTHERS = 5
const FRESH_MS = 4000
const TICK_MS = 5000
const QUIET_EVERY_MS = 15_000
const FULL_EVERY_MS = 300_000
const POINTS = 400
const KEEP_DAYS = 3
const BUSY_CPU = 1

interface Proc {
  pid: number
  ppid: number
  cpu: number
  kb: number
  name: string
}

const run = (cmd: string, args: string[]): Promise<string> =>
  new Promise((done, fail) => execFile(cmd, args, { maxBuffer: 16 * 1024 * 1024, timeout: 10_000 }, (err, out) => (err ? fail(err) : done(out))))

const round = (n: number) => Math.round(n * 10) / 10

function groups(procs: Proc[], limit: number): ProcGroup[] {
  const by = new Map<string, ProcGroup>()
  for (const p of procs) {
    const g = by.get(p.name) ?? { name: p.name, count: 0, cpu: 0, mb: 0 }
    g.count++
    g.cpu += p.cpu
    g.mb += p.kb / 1024
    by.set(p.name, g)
  }
  return [...by.values()]
    .sort((a, b) => b.cpu - a.cpu || b.mb - a.mb)
    .slice(0, limit)
    .map((g) => ({ ...g, cpu: round(g.cpu), mb: Math.round(g.mb) }))
}

function attribute(procs: Proc[], roots: Map<number, string>, cwds: Map<string, string>): { sessions: (SessionLoad & { heaviestPid: number | null })[]; others: ProcGroup[] } {
  const byPid = new Map(procs.map((p) => [p.pid, p]))
  const owner = new Map<number, string | null>()
  const ownerOf = (pid: number): string | null => {
    const path: number[] = []
    let at: number | undefined = pid
    let found: string | null = null
    while (at !== undefined && at > 1 && !path.includes(at)) {
      const known = owner.get(at)
      if (known !== undefined) {
        found = known
        break
      }
      const root = roots.get(at)
      if (root) {
        found = root
        break
      }
      path.push(at)
      at = byPid.get(at)?.ppid
    }
    for (const p of path) owner.set(p, found)
    return found
  }
  const mine = new Map<string, Proc[]>()
  const rest: Proc[] = []
  for (const p of procs) {
    const id = ownerOf(p.pid)
    if (!id) rest.push(p)
    else mine.set(id, [...(mine.get(id) ?? []), p])
  }
  const sessions = [...mine].map(([id, list]) => {
    const busiest = list.reduce((a, b) => (b.cpu > a.cpu ? b : a))
    return {
      id,
      cwd: cwds.get(id) ?? null,
      cpu: round(list.reduce((n, p) => n + p.cpu, 0)),
      mb: Math.round(list.reduce((n, p) => n + p.kb, 0) / 1024),
      procs: list.length,
      top: groups(list, TOP),
      heaviest: null,
      heaviestPid: busiest.cpu >= BUSY_CPU ? busiest.pid : null
    }
  })
  return { sessions: sessions.sort((a, b) => b.cpu - a.cpu || b.mb - a.mb), others: groups(rest, OTHERS) }
}

const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export interface HeadlessView {
  at: string
  host: string
  count: number
  cpu: number
  mb: number
  servers: { pid: number; command: string }[]
}

export async function headlessView(): Promise<HeadlessView> {
  const out = await run('ps', ['-axo', 'pid=,pcpu=,rss=,command='])
  let count = 0
  let cpu = 0
  let kb = 0
  const servers: { pid: number; command: string }[] = []
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+([\d.]+)\s+(\d+)\s+(.+)$/.exec(line)
    if (!m) continue
    if (/^\S*node\S* \S*headless-server\.mjs/.test(m[4])) servers.push({ pid: +m[1], command: m[4].replace(homedir(), '~').slice(0, 200) })
    else if (/chrome-headless-shell|headless_shell|Chromium.*--headless|chrome.*--headless/.test(m[4])) {
      count++
      cpu += +m[2]
      kb += +m[3]
    }
  }
  return { at: new Date().toISOString(), host: hostname(), count, cpu: round(cpu), mb: Math.round(kb / 1024), servers }
}

export class Resources {
  private last: ResourcesView | null = null
  private lastMs = 0
  private pending: Promise<ResourcesView> | null = null
  private wroteMs = 0
  private fullMs = 0
  private readonly logDir: string

  constructor(
    private agentDir: string,
    private claudeDir = process.env.HARNESS_CLAUDE_DIR || process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
  ) {
    this.logDir = join(agentDir, 'resources')
  }

  view(): Promise<ResourcesView> {
    if (this.last && Date.now() - this.lastMs < FRESH_MS) return Promise.resolve(this.last)
    this.pending ??= this.sample().finally(() => (this.pending = null))
    return this.pending
  }

  start(): void {
    this.prune()
    setInterval(
      idleSlowed(() => {
        this.view().then(
          (v) => this.log(v),
          () => undefined
        )
      }),
      Number(process.env.HARNESS_RESOURCES_TICK_MS) || TICK_MS
    ).unref()
  }

  private roots(): { roots: Map<number, string>; cwds: Map<string, string> } {
    const roots = new Map<number, string>()
    const cwds = new Map<string, string>()
    const names = (dir: string): string[] => {
      try {
        return readdirSync(dir)
      } catch {
        return []
      }
    }
    const sessions = join(this.claudeDir, 'sessions')
    for (const name of names(sessions)) {
      if (!/^\d+\.json$/.test(name)) continue
      try {
        const o = JSON.parse(readFileSync(join(sessions, name), 'utf8'))
        if (typeof o?.pid !== 'number' || typeof o.sessionId !== 'string') continue
        roots.set(o.pid, o.sessionId)
        if (typeof o.cwd === 'string') cwds.set(o.sessionId, o.cwd)
      } catch {
      }
    }
    const lanes = join(this.agentDir, 'lanes')
    for (const chat of names(lanes)) {
      for (const file of ['runner.pid', 'claude.pid']) {
        try {
          const pid = Number(readFileSync(join(lanes, chat, file), 'utf8'))
          if (pid > 1) roots.set(pid, chat)
        } catch {
        }
      }
    }
    return { roots, cwds }
  }

  private async sample(): Promise<ResourcesView> {
    const base = { at: new Date().toISOString(), cores: cpus().length, load: round(loadavg()[0]) }
    let view: ResourcesView
    try {
      const procs: Proc[] = []
      for (const line of (await run('ps', ['-axo', 'pid=,ppid=,pcpu=,rss=,comm='])).split('\n')) {
        const m = /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(.+)$/.exec(line)
        if (m) procs.push({ pid: +m[1], ppid: +m[2], cpu: +m[3], kb: +m[4], name: basename(m[5].trim()).slice(0, 40) })
      }
      const { roots, cwds } = this.roots()
      const { sessions, others } = attribute(procs, roots, cwds)
      const commands = await this.commands(sessions.map((s) => s.heaviestPid).filter((p): p is number => p !== null))
      view = { ...base, sessions: sessions.map(({ heaviestPid, ...s }) => ({ ...s, heaviest: heaviestPid ? (commands.get(heaviestPid) ?? null) : null })), others, error: null }
    } catch (e) {
      view = { ...base, sessions: [], others: [], error: e instanceof Error ? e.message : String(e) }
    }
    this.last = view
    this.lastMs = Date.now()
    return view
  }

  private async commands(pids: number[]): Promise<Map<number, string>> {
    const found = new Map<number, string>()
    if (!pids.length) return found
    const out = await run('ps', ['-o', 'pid=,command=', '-p', pids.join(',')]).catch((e: { stdout?: string }) => e.stdout ?? '')
    for (const line of out.split('\n')) {
      const m = /^\s*(\d+)\s+(.+)$/.exec(line)
      if (m) found.set(+m[1], m[2].replace(homedir(), '~').slice(0, 200))
    }
    return found
  }

  private isWriter(): boolean {
    const file = join(this.logDir, 'writer.pid')
    try {
      const holder = Number(readFileSync(file, 'utf8'))
      if (holder === process.pid) return true
      if (holder > 1 && alive(holder)) return false
    } catch {
    }
    writeFileSync(file, String(process.pid))
    return true
  }

  private log(view: ResourcesView): void {
    try {
      mkdirSync(this.logDir, { recursive: true })
      if (view.error || !this.isWriter()) return
      const now = new Date(view.at)
      const busy = view.sessions.filter((s) => s.cpu >= BUSY_CPU)
      const full = now.getTime() - this.fullMs >= FULL_EVERY_MS
      if (!full && !busy.length && now.getTime() - this.wroteMs < QUIET_EVERY_MS) return
      this.wroteMs = now.getTime()
      if (full) {
        if (this.fullMs) this.prune()
        this.fullMs = now.getTime()
      }
      const line = { at: view.at, cores: view.cores, load: view.load, full, sessions: full ? view.sessions : busy, others: full || view.load > view.cores ? view.others : undefined }
      const fd = openSync(join(this.logDir, `${day(now)}.jsonl`), 'a')
      try {
        writeSync(fd, JSON.stringify(line) + '\n')
        fsyncSync(fd)
      } finally {
        closeSync(fd)
      }
    } catch (e) {
      console.error('resources log:', e)
    }
  }

  async history(id: string, fromMs: number, toMs: number): Promise<{ recorded: boolean; samples: ResourceSample[] }> {
    const samples: ResourceSample[] = []
    let recorded = false
    let mb = 0
    for (let d = new Date(fromMs); day(d) <= day(new Date(toMs)); d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
      const text = await readFile(join(this.logDir, `${day(d)}.jsonl`), 'utf8').catch(() => '')
      for (const line of text.split('\n')) {
        const t = Date.parse(line.slice(7, 31))
        if (!(t >= fromMs - QUIET_EVERY_MS && t <= toMs + QUIET_EVERY_MS)) continue
        recorded = true
        if (!line.includes(id)) {
          if (line.includes('"full":true')) mb = 0
          samples.push({ t, cpu: 0, mb, programs: '' })
          continue
        }
        try {
          const s = (JSON.parse(line) as { sessions: SessionLoad[] }).sessions.find((x) => x.id === id)
          if (!s) continue
          mb = s.mb
          samples.push({ t, cpu: s.cpu, mb, programs: s.top.filter((g) => g.name !== 'claude').map((g) => (g.count > 1 ? `${g.name} ×${g.count}` : g.name)).join(', ') })
        } catch {
        }
      }
    }
    return { recorded, samples }
  }

  private prune(): void {
    const oldest = day(new Date(Date.now() - KEEP_DAYS * 86_400_000))
    try {
      for (const name of readdirSync(this.logDir)) {
        if (/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name) && name.slice(0, 10) < oldest) unlinkSync(join(this.logDir, name))
      }
    } catch {
    }
  }
}

interface ResourceSample {
  t: number
  cpu: number
  mb: number
  programs: string
}

export function withResources(t: Trajectory, history: { recorded: boolean; samples: ResourceSample[] }, cores: number, text: (t: Omit<Trajectory, 'text'>) => string): Trajectory {
  const origin = t.startedAt ? Date.parse(t.startedAt) : NaN
  if (!history.recorded || Number.isNaN(origin)) return { ...t, resources: { recorded: false, cores, points: [], peakCpu: 0, peakMb: 0, peakCpuStep: null } }
  const samples = history.samples.map((s) => ({ ...s, at: s.t - origin })).filter((s) => s.at >= 0 && s.at <= t.totalMs)
  const steps = t.steps.map((step) => {
    if (step.kind !== 'tool') return step
    let during = samples.filter((s) => s.at >= step.start && s.at <= step.start + step.ms)
    if (!during.length) {
      const mid = step.start + step.ms / 2
      const near = samples.reduce<(typeof samples)[number] | null>((a, s) => (!a || Math.abs(s.at - mid) < Math.abs(a.at - mid) ? s : a), null)
      during = near && Math.abs(near.at - mid) <= TICK_MS ? [near] : []
    }
    if (!during.length) return step
    const peak = during.reduce((a, s) => (s.cpu > a.cpu ? s : a))
    return { ...step, peakCpu: Math.round(peak.cpu), peakMb: Math.max(...during.map((s) => s.mb)), programs: peak.programs || undefined }
  })
  const span = Math.max(t.totalMs, 1) / POINTS
  const points: TrajectoryResources['points'] = []
  for (const s of samples) {
    const last = points[points.length - 1]
    if (last && Math.floor(last.at / span) === Math.floor(s.at / span)) {
      last.cpu = Math.max(last.cpu, s.cpu)
      last.mb = Math.max(last.mb, s.mb)
    } else points.push({ at: s.at, cpu: s.cpu, mb: s.mb })
  }
  const peakCpu = Math.max(0, ...steps.map((s) => s.peakCpu ?? 0), ...points.map((p) => p.cpu))
  const peakCpuStep = steps.reduce<number | null>((best, s, i) => ((s.peakCpu ?? 0) > (best === null ? 0 : (steps[best].peakCpu ?? 0)) ? i : best), null)
  const next = { ...t, steps, resources: { recorded: true, cores, points, peakCpu: Math.round(peakCpu), peakMb: Math.max(0, ...points.map((p) => p.mb)), peakCpuStep } }
  return { ...next, text: text(next) }
}
