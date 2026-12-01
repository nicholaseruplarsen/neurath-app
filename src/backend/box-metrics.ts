import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { BoxMetrics, BoxSample } from '../shared/skypilot'

const SAMPLE_S = 15
const KEEP_MS = 60 * 60_000
const RING = Math.ceil(KEEP_MS / (SAMPLE_S * 1000)) + 4
const LIST_EVERY_MS = 60_000
const SAVE_EVERY_MS = 60_000
const RETRY_MS = 60_000
const WATCHED_MS = 90_000

const SCRIPT = `command -v nvidia-smi >/dev/null && nvidia-smi --query-gpu=index,utilization.gpu,memory.used,memory.total,power.draw,power.limit --format=csv,noheader,nounits -l ${SAMPLE_S} 2>/dev/null | while IFS= read -r l; do echo "G $l"; done &
while :; do echo "C $(head -1 /proc/stat)"; echo "M $(awk '/^MemTotal|^MemAvailable/{printf "%s ", $2}' /proc/meminfo)"; echo T; sleep ${SAMPLE_S}; done`

export interface BoxTarget {
  name: string
  args: string[]
}

export function ownTargets(own: unknown): BoxTarget[] {
  const list = own && typeof own === 'object' ? (own as { machines?: unknown }).machines : null
  return (Array.isArray(list) ? list : []).flatMap((m: { name?: unknown; ssh?: unknown }) =>
    typeof m?.name === 'string' && Array.isArray(m.ssh) && m.ssh.length && m.ssh.every((a) => typeof a === 'string') ? [{ name: m.name, args: m.ssh as string[] }] : []
  )
}

const FILE = () => process.env.HARNESS_BOX_METRICS_FILE || join(homedir(), '.neurath', 'box-metrics.json')

const n = (s: string | undefined): number | null => {
  const v = Number(s?.trim())
  return s !== undefined && s.trim() !== '' && Number.isFinite(v) ? v : null
}
const round = (v: number | null, d = 1): number | null => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d)

interface Gpu {
  util: number | null
  usedMib: number | null
  totalMib: number | null
  powerW: number | null
  limitW: number | null
  at: number
}

class Stream {
  child: ChildProcess | null = null
  error: string | null = null
  private cpu: { busy: number; total: number } | null = null
  private mem: { totalKb: number; availKb: number } | null = null
  private gpus = new Map<number, Gpu>()
  private buf = ''
  private stderr = ''

  constructor(
    readonly name: string,
    readonly args: string[],
    private add: (s: BoxSample) => void
  ) {}

  start(): void {
    this.stderr = ''
    const child = spawn('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3', '-o', 'LogLevel=ERROR', ...this.args, SCRIPT], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    this.child = child
    child.stdout!.setEncoding('utf8').on('data', (d: string) => {
      this.error = null
      this.buf += d
      let i: number
      while ((i = this.buf.indexOf('\n')) >= 0) {
        this.line(this.buf.slice(0, i))
        this.buf = this.buf.slice(i + 1)
      }
    })
    child.stderr!.setEncoding('utf8').on('data', (d: string) => (this.stderr = (this.stderr + d).slice(-500)))
    child.on('error', (e) => (this.error = e.message))
    child.on('exit', (code) => {
      if (this.child !== child) return
      this.child = null
      this.cpu = null
      this.error = this.stderr.trim().split('\n').filter(Boolean).pop() || `ssh ${this.name} ended (${code ?? 'killed'})`
    })
  }

  stop(): void {
    const c = this.child
    this.child = null
    c?.kill()
  }

  private line(l: string): void {
    const tag = l.slice(0, 2)
    const rest = l.slice(2)
    if (tag === 'C ') {
      const f = rest.trim().split(/\s+/).slice(1).map(Number)
      if (f.length < 4 || f.some((x) => !Number.isFinite(x))) return
      const idle = f[3] + (f[4] ?? 0)
      const total = f.slice(0, 8).reduce((a, b) => a + b, 0)
      const prev = this.cpu
      this.cpu = { busy: total - idle, total }
      this.pendingCpu = prev && total > prev.total ? (100 * (total - idle - prev.busy)) / (total - prev.total) : null
    } else if (tag === 'M ') {
      const [t, a] = rest.trim().split(/\s+/).map(Number)
      if (t > 0 && Number.isFinite(a)) this.mem = { totalKb: t, availKb: a }
    } else if (tag === 'G ') {
      const f = rest.split(',')
      const index = n(f[0])
      if (index === null || f.length < 6) return
      this.gpus.set(index, { util: n(f[1]), usedMib: n(f[2]), totalMib: n(f[3]), powerW: n(f[4]), limitW: n(f[5]), at: Date.now() })
    } else if (l === 'T') {
      this.sample()
    }
  }

  private pendingCpu: number | null = null

  private sample(): void {
    const now = Date.now()
    const gpus = [...this.gpus.values()].filter((g) => now - g.at < 3 * SAMPLE_S * 1000)
    const sum = (k: keyof Gpu): number | null => (gpus.some((g) => g[k] !== null) ? gpus.reduce((a, g) => a + ((g[k] as number | null) ?? 0), 0) : null)
    const utils = gpus.map((g) => g.util).filter((u): u is number => u !== null)
    const used = sum('usedMib')
    const total = sum('totalMib')
    const m = this.mem
    this.add({
      t: now,
      cpu: round(this.pendingCpu),
      ramUsedGb: m ? round((m.totalKb - m.availKb) / 1024 / 1024, 2) : null,
      ramTotalGb: m ? round(m.totalKb / 1024 / 1024, 2) : null,
      gpus: gpus.length,
      gpu: utils.length ? round(utils.reduce((a, b) => a + b, 0) / utils.length) : null,
      vramUsedGb: used === null ? null : round(used / 1024, 2),
      vramTotalGb: total === null ? null : round(total / 1024, 2),
      powerW: round(sum('powerW'), 0),
      powerLimitW: round(sum('limitW'), 0)
    })
  }
}

export class BoxMetricsCollector {
  private streams = new Map<string, Stream>()
  private history: Record<string, BoxSample[]> = {}
  private retryAt = new Map<string, number>()
  private timer: NodeJS.Timeout | null = null
  private dirty = false
  private savedAt = 0
  private viewedAt = 0

  private clusters: BoxTarget[] = []
  private own: BoxTarget[] = []

  constructor(
    private upClusters: () => Promise<string[] | null>,
    private ownBoxes: () => Promise<BoxTarget[] | null> = async () => []
  ) {
    try {
      const saved = JSON.parse(readFileSync(FILE(), 'utf8'))
      if (saved && typeof saved === 'object') this.history = saved
    } catch {}
  }

  start(): void {
    if (this.timer) return
    void this.tick()
    this.timer = setInterval(() => void this.tick(), LIST_EVERY_MS)
    this.timer.unref?.()
    process.once('exit', () => this.stop())
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    for (const s of this.streams.values()) s.stop()
    this.streams.clear()
    this.save(true)
  }

  view(): BoxMetrics {
    const idle = Date.now() - this.viewedAt > WATCHED_MS
    this.viewedAt = Date.now()
    if (idle && this.timer) void this.tick()
    const since = Date.now() - KEEP_MS
    const out: BoxMetrics = {}
    for (const [name, samples] of Object.entries(this.history)) {
      const s = this.streams.get(name)
      const kept = samples.filter((x) => x.t >= since)
      if (!kept.length && !s) continue
      out[name] = { samples: kept, live: !!s?.child && !s.error, error: s?.error ?? null }
    }
    for (const [name, s] of this.streams) if (!out[name]) out[name] = { samples: [], live: !!s.child && !s.error, error: s.error }
    return out
  }

  private async tick(): Promise<void> {
    if (Date.now() - this.viewedAt > WATCHED_MS) {
      for (const s of this.streams.values()) s.stop()
      this.streams.clear()
      this.save(false)
      return
    }
    const [clusters, own] = await Promise.all([this.upClusters().catch(() => null), this.ownBoxes().catch(() => null)])
    if (clusters) this.clusters = clusters.map((name) => ({ name, args: [name] }))
    if (own) this.own = own
    const wanted = new Map<string, BoxTarget>()
    for (const t of [...this.clusters, ...this.own]) if (!wanted.has(t.name)) wanted.set(t.name, t)
    for (const [name, s] of this.streams) {
      const t = wanted.get(name)
      if (t && t.args.join(' ') === s.args.join(' ')) continue
      s.stop()
      this.streams.delete(name)
    }
    for (const t of wanted.values()) {
      let s = this.streams.get(t.name)
      if (!s) {
        s = new Stream(t.name, t.args, (x) => this.add(t.name, x))
        this.streams.set(t.name, s)
      }
      if (!s.child && Date.now() >= (this.retryAt.get(t.name) ?? 0)) {
        this.retryAt.set(t.name, Date.now() + RETRY_MS)
        s.start()
      }
    }
    const since = Date.now() - KEEP_MS
    for (const [name, samples] of Object.entries(this.history)) {
      if (this.streams.has(name)) continue
      if (!samples.length || samples[samples.length - 1].t < since) {
        delete this.history[name]
        this.dirty = true
      }
    }
    this.save(false)
  }

  private add(name: string, s: BoxSample): void {
    const list = (this.history[name] ??= [])
    list.push(s)
    if (list.length > RING) list.splice(0, list.length - RING)
    this.dirty = true
    this.save(false)
  }

  private save(now: boolean): void {
    if (!this.dirty || (!now && Date.now() - this.savedAt < SAVE_EVERY_MS)) return
    try {
      const path = FILE()
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path + '.tmp', JSON.stringify(this.history))
      renameSync(path + '.tmp', path)
      this.dirty = false
      this.savedAt = Date.now()
    } catch {}
  }
}
