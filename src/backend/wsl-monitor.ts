import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import { sshDeclares, type WslHistory, type WslPoint, type WslSample, type WslView } from '../shared/wsl-monitor'
import { WslGrouper, type PsRow } from './wsl-groups'

const STEP_MS = 2000
const STRIP_STEP_MS = 15_000
const SSH_CONNECTION_FAILED = 255
const KEEP = 150
const IDLE_MS = 20_000
const WAIT_MS = 20_000
const BIN = '~/.local/bin/btop-graphs'
const HISTORY = 1800
const MAX_POINTS = 360

export class WslMonitor {
  private child: ChildProcess | null = null
  private samples: WslSample[] = []
  private points: WslPoint[] = []
  private grouper = new WslGrouper()
  private buf = ''
  private stderr = ''
  private error: string | null = null
  private watchedAt = 0
  private startedAt = 0
  private retryAt = 0
  private step = STRIP_STEP_MS
  private fullAt = 0
  private failures = 0
  private linkUp = false
  private warming = true
  private waiters = new Set<() => void>()
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(
    readonly host = process.env.HARNESS_WSL_HOST || 'devbox',
    private sshArgs: () => string[] = () => []
  ) {}

  private local(): boolean {
    return process.platform === 'linux' && existsSync(join(homedir(), '.local/bin/btop-graphs')) && (hostname() === this.host || !!process.env.WSL_DISTRO_NAME)
  }

  private configuredMemo: boolean | null = null

  private configured(): boolean {
    if (this.configuredMemo !== null) return this.configuredMemo
    let config = ''
    try {
      config = readFileSync(join(homedir(), '.ssh', 'config'), 'utf8')
    } catch {}
    let resolved = this.host
    try {
      resolved = /^hostname (.+)$/m.exec(execFileSync('ssh', ['-G', this.host], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }))?.[1] ?? this.host
    } catch {}
    this.configuredMemo = this.local() || !!process.env.HARNESS_WSL_HOST || sshDeclares(config, this.host) || resolved !== this.host
    return this.configuredMemo
  }

  async watch(since = 0, full = true): Promise<WslView> {
    if (!this.configured()) return { ...this.view(since), unset: true }
    this.watchedAt = Date.now()
    if (full) this.fullAt = Date.now()
    this.ensure()
    const newer = () => this.samples.length > 0 && this.samples[this.samples.length - 1].t > since
    if (!newer()) {
      await new Promise<void>((resolve) => {
        const done = () => (clearTimeout(t), this.waiters.delete(done), resolve())
        const t = setTimeout(done, WAIT_MS)
        this.waiters.add(done)
      })
    }
    return this.view(since)
  }

  view(since = 0): WslView {
    const last = this.samples[this.samples.length - 1] ?? null
    const lastAt = last ? last.receivedAt : null
    const live = !!this.child && lastAt !== null && Date.now() - lastAt < this.step * 4
    const state: WslView['state'] = live ? 'live' : this.child && !this.error ? (last ? 'stalled' : 'connecting') : last || this.error ? 'disconnected' : 'idle'
    const selfs = this.samples.slice(-30).map((s) => s.self)
    return {
      state,
      host: this.host,
      reason: state === 'live' ? null : this.error ?? (state === 'stalled' ? `no sample from ${this.host} for ${Math.round((Date.now() - (lastAt ?? 0)) / 1000)} s` : null),
      stepMs: this.step,
      lastAt,
      linkUp: state !== 'live' && this.linkUp,
      cost: selfs.length ? selfs.reduce((a, b) => a + b, 0) / selfs.length : null,
      samples: this.samples.filter((s) => s.t > since)
    }
  }

  history(range = 120): WslHistory {
    this.watchedAt = Date.now()
    this.ensure()
    const r = Math.max(60, Math.min(3600, Number(range) || 120))
    const last = this.samples[this.samples.length - 1]
    const end = this.points[this.points.length - 1]?.t ?? Date.now()
    const inRange = this.points.filter((p) => p.t > end - r * 1000)
    return {
      rangeSeconds: r,
      oldestHeldAt: this.points[0]?.t ?? null,
      cores: last?.cores.length ?? 0,
      ramTotal: last?.ram[1] ?? 0,
      vramTotal: last?.gpus[0]?.vram[1] ?? null,
      points: bucket(inRange, Math.ceil(inRange.length / MAX_POINTS))
    }
  }

  private ensure(): void {
    if (!this.timer) this.timer = setInterval(() => this.tick(), STEP_MS * 2)
    if (this.child && this.wanted() !== this.step) this.stop()
    if (this.child || Date.now() < this.retryAt) return
    this.start()
  }

  private tick(): void {
    const watched = Date.now() - this.watchedAt < IDLE_MS
    if (!watched) {
      this.stop()
      if (this.timer) clearInterval(this.timer)
      this.timer = null
      return
    }
    const last = this.samples[this.samples.length - 1]
    const silentSince = Math.max(this.startedAt, last?.receivedAt ?? 0)
    if (this.child && this.wanted() !== this.step) this.stop()
    if (this.child && Date.now() - silentSince > this.step * 8) {
      this.error = `no sample from ${this.host} for ${Math.round((Date.now() - silentSince) / 1000)} s`
      this.linkUp = false
      this.stop()
      this.wake()
    }
    if (!this.child && Date.now() >= this.retryAt) this.start()
  }

  private start(): void {
    this.stderr = ''
    this.buf = ''
    this.startedAt = Date.now()
    this.warming = true
    this.step = this.wanted()
    const cmd = `exec ${BIN} --stream ${this.step}`
    const child = this.local()
      ? spawn('sh', ['-c', cmd], { stdio: ['ignore', 'pipe', 'pipe'] })
      : spawn('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=5', '-o', 'ServerAliveCountMax=2', '-o', 'LogLevel=ERROR', ...this.sshArgs(), this.host, cmd], {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true
        })
    this.child = child
    child.stdout!.setEncoding('utf8').on('data', (d: string) => {
      this.buf += d
      let i: number
      while ((i = this.buf.indexOf('\n')) >= 0) {
        this.line(this.buf.slice(0, i))
        this.buf = this.buf.slice(i + 1)
      }
      if (this.buf.length > 1e6) this.buf = ''
    })
    child.stderr!.setEncoding('utf8').on('data', (d: string) => (this.stderr = (this.stderr + d).slice(-500)))
    child.on('error', (e) => ((this.error = e.message), (this.linkUp = false)))
    child.on('exit', (code) => {
      if (this.child !== child) return
      this.child = null
      this.linkUp = this.local() || (code !== null && code !== SSH_CONNECTION_FAILED)
      this.error = this.stderr.trim().split('\n').filter(Boolean).pop() || `the stream from ${this.host} ended (${code ?? 'killed'})`
      this.failures++
      this.retryAt = Date.now() + Math.min(60_000, 5000 * 2 ** Math.min(4, this.failures - 1))
      this.wake()
    })
  }

  private wanted(): number {
    return Date.now() - this.fullAt < IDLE_MS ? STEP_MS : STRIP_STEP_MS
  }

  private stop(): void {
    const c = this.child
    this.child = null
    c?.kill()
  }

  private line(l: string): void {
    if (!l.startsWith('{')) return
    let s: WslSample
    try {
      const raw = JSON.parse(l) as Omit<WslSample, 'receivedAt'> & { ps?: PsRow[]; psNet?: boolean; irq?: number; reaped?: [number, number][] }
      const { ps, psNet, irq, reaped, ...rest } = raw
      if (!Number.isFinite(rest.t)) return
      const learned = this.grouper.point({ ...rest, ps, psNet, irq, reaped })
      const point = this.warming ? undefined : learned
      if (ps) this.warming = false
      if (point) point.split = { io: [rest.io[0], rest.io[1]], net: [rest.net[0], rest.net[1]] }
      s = { ...rest, receivedAt: Date.now(), ...(point ? { point } : {}) }
      if (point) {
        this.points.push(point)
        if (this.points.length > HISTORY) this.points.splice(0, this.points.length - HISTORY)
      }
    } catch {
      return
    }
    this.error = null
    this.failures = 0
    this.samples.push(s)
    if (this.samples.length > KEEP) this.samples.splice(0, this.samples.length - KEEP)
    this.wake()
  }

  private wake(): void {
    for (const w of [...this.waiters]) w()
  }
}

function bucket(points: WslPoint[], n: number): WslPoint[] {
  if (n <= 1) return points
  const out: WslPoint[] = []
  for (let i = 0; i < points.length; i += n) {
    const b = points.slice(i, i + n)
    const avg = (f: (p: WslPoint) => number | null) => {
      const v = b.map(f).filter((x): x is number => x !== null)
      return v.length ? v.reduce((a, c) => a + c, 0) / v.length : null
    }
    const groups = {} as WslPoint['groups']
    const totals = {} as WslPoint['totals']
    for (const m of ['cpu', 'mem', 'io', 'net'] as const) {
      totals[m] = avg((p) => p.totals[m]) ?? 0
      const g: Record<string, number> = {}
      for (const p of b) for (const [k, v] of Object.entries(p.groups[m])) g[k] = (g[k] ?? 0) + v / b.length
      groups[m] = g
    }
    const pair = (k: 'io' | 'net', i: 0 | 1) => avg((p) => p.split?.[k][i] ?? null) ?? 0
    const split = b.some((p) => p.split) ? { io: [pair('io', 0), pair('io', 1)] as [number, number], net: [pair('net', 0), pair('net', 1)] as [number, number] } : undefined
    out.push({ t: b[b.length - 1].t, cpuTemp: avg((p) => p.cpuTemp), gpu: avg((p) => p.gpu), gpuTemp: avg((p) => p.gpuTemp), vram: avg((p) => p.vram), totals, groups, ...(split ? { split } : {}) })
  }
  return out
}
