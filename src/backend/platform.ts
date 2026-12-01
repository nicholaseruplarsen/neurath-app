import { connect } from 'node:net'
import { PLATFORM_PROJECTS, type PlatformStatus } from '../shared/platform'
import { crossHostPeek, crossHostRead, forwardPorts, suspectForwards } from './cross-host'

const RUNS_WAIT_MS = 6_000

const PLATFORM = (process.env.HARNESS_PLATFORM_URL || 'http://127.0.0.1:8775').replace(/\/+$/, '')
const MLFLOW = (process.env.HARNESS_MLFLOW_URL || 'http://127.0.0.1:5055').replace(/\/+$/, '')
const TUNNEL_HOST = process.env.HARNESS_PLATFORM_SSH ?? (process.platform === 'darwin' ? 'devbox' : '')
const API = '/api/addons/platform'
const TTL: Record<string, number> = { runs: 30_000, card: 60_000, compare: 60_000, gates: 60_000, curve: 60_000, api: 120_000 }

const FORWARD_FRESH_MS = 15_000
const GATE_A_SHOWN = 12

const port = (url: string) => new URL(url).port || '80'

const listening = (p: number) =>
  new Promise<boolean>((resolve) => {
    const s = connect({ host: '127.0.0.1', port: p })
    const end = (up: boolean) => {
      s.destroy()
      resolve(up)
    }
    s.once('connect', () => end(true))
    s.once('error', () => end(false))
    s.setTimeout(1000, () => end(false))
  })

export class Tunnel {
  constructor(private readonly ports: string[] = [port(PLATFORM), port(MLFLOW)]) {}

  private forwardedAt = 0
  private opening: Promise<void> | null = null
  private lastError: string | null = null

  get host(): string | null {
    return TUNNEL_HOST || null
  }

  error(): string | null {
    return this.lastError
  }

  open(): Promise<void> {
    if (!TUNNEL_HOST || Date.now() - this.forwardedAt < FORWARD_FRESH_MS) return Promise.resolve()
    this.opening ??= forwardPorts(TUNNEL_HOST, this.ports)
      .then(
        () => {
          this.forwardedAt = Date.now()
          this.lastError = null
        },
        async (e: Error) => {
          const up = await listening(Number(this.ports[0].split(':')[0]))
          this.lastError = up ? null : `ssh tunnel to ${TUNNEL_HOST}: ${e.message}`
          if (up) this.forwardedAt = Date.now()
        }
      )
      .finally(() => (this.opening = null))
    return this.opening
  }

  close(): void {
    this.forwardedAt = 0
    if (TUNNEL_HOST) suspectForwards(TUNNEL_HOST)
  }

  private healing: Promise<boolean> | null = null

  healIfStalled(): Promise<boolean> {
    if (!TUNNEL_HOST) return Promise.resolve(false)
    this.healing ??= (async () => {
      const answers = await fetch(`${PLATFORM}/api/version`, { signal: AbortSignal.timeout(3000) }).then(
        () => true,
        () => false
      )
      if (answers) return false
      this.close()
      await this.open()
      return true
    })().finally(() => (this.healing = null))
    return this.healing
  }
}

function describe(e: unknown, origin: string, timeoutMs = 15_000): string {
  const err = e as { cause?: { code?: string }; name?: string; message?: string }
  if (err?.cause?.code === 'ECONNREFUSED') return `nothing answers at ${origin}`
  if (err?.name === 'TimeoutError') return `${origin} gave no answer within ${Math.round(timeoutMs / 1000)} s`
  return err?.message ?? String(e)
}

function summaryOnly(body: unknown): unknown {
  if (!body || typeof body !== 'object') return body
  const { gate_b: _full, gate_a: refused, ...rest } = body as Record<string, unknown>
  return Array.isArray(refused) ? { ...rest, gate_a: refused.slice(0, GATE_A_SHOWN) } : rest
}

export class Platform {
  private readonly tunnel = new Tunnel()

  private async get(base: string, path: string, timeoutMs = 15_000, post?: unknown): Promise<unknown> {
    const url = `${base}${path}`
    const once = async () => {
      const res = await fetch(url, {
        method: post === undefined ? 'GET' : 'POST',
        headers: post === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: post === undefined ? undefined : JSON.stringify(post),
        signal: AbortSignal.timeout(timeoutMs)
      })
      const text = await res.text()
      let body: unknown
      try {
        body = JSON.parse(text)
      } catch {
        throw new Error(res.ok ? `${new URL(url).origin} did not answer JSON` : `${res.status} ${res.statusText} from ${path.split('?')[0]}`)
      }
      if (!res.ok) {
        const said = (body as { error?: unknown; detail?: unknown; message?: unknown }) ?? {}
        const why = [said.error, said.detail, said.message].find((x) => typeof x === 'string')
        throw new Error(`${res.status} from ${path.split('?')[0]}${why ? `: ${why}` : ''}`)
      }
      return body
    }
    await this.tunnel.open()
    try {
      return await once()
    } catch (e) {
      const err = e as { cause?: { code?: string }; name?: string }
      const refused = err.cause?.code === 'ECONNREFUSED'
      if ((!refused && err.name !== 'TimeoutError') || !this.tunnel.host) throw new Error(describe(e, new URL(url).origin, timeoutMs))
      if (refused) {
        this.tunnel.close()
        await this.tunnel.open()
      } else if (!(await this.tunnel.healIfStalled())) throw new Error(describe(e, new URL(url).origin, timeoutMs))
      try {
        return await once()
      } catch (again) {
        const why = this.tunnel.error()
        throw new Error(`${describe(again, new URL(url).origin, timeoutMs)}${why ? `; ${why}` : ` on devbox (through the ssh tunnel to ${this.tunnel.host})`}`)
      }
    }
  }

  private cached(kind: string, key: string, load: () => Promise<unknown>, fresh = false): Promise<unknown> {
    return crossHostRead(`platform.${kind} ${key}`, TTL[kind] ?? 30_000, load, { fresh })
  }

  reconnect(): void {
    this.tunnel.close()
  }

  readyFor(url: string, stalled = false): Promise<void> {
    if (new URL(url).origin !== new URL(PLATFORM).origin) return Promise.resolve()
    if (stalled) this.tunnel.close()
    return this.tunnel.open()
  }

  status(): PlatformStatus {
    return { platform: PLATFORM, mlflow: MLFLOW, tunnel: this.tunnel.host, tunnelError: this.tunnel.error() }
  }

  private runsQuery(project?: string, effort?: string, limit?: number): string {
    const q = new URLSearchParams()
    if (project) q.set('project', project)
    if (effort) q.set('effort', effort)
    q.set('limit', String(Math.max(1, Math.min(500, Number(limit) || 200))))
    return q.toString()
  }

  runs(project?: string, effort?: string, limit?: number, fresh?: boolean): Promise<unknown> {
    const qs = this.runsQuery(project, effort, limit)
    const load = (q: string) => () => this.get(PLATFORM, `${API}/runs?${q}`, RUNS_WAIT_MS)
    if (!effort) {
      for (const p of [undefined, ...PLATFORM_PROJECTS, 'platform']) {
        const q = this.runsQuery(p, undefined, limit)
        if (q !== qs) void this.cached('runs', q, load(q)).catch(() => undefined)
      }
    }
    const asked = this.cached('runs', qs, load(qs), fresh)
    if (fresh || !project || crossHostPeek(`platform.runs ${qs}`) !== undefined) return asked
    const all = crossHostPeek<{ runs?: { project?: string }[] }>(`platform.runs ${this.runsQuery(undefined, effort, limit)}`)
    if (!all || !Array.isArray(all.runs)) return asked
    void asked.catch(() => undefined)
    return Promise.resolve({ ...all, runs: all.runs.filter((r) => r.project === project), partial: true })
  }

  card(runId: string): Promise<unknown> {
    const id = String(runId ?? '').trim()
    if (!id) return Promise.reject(new Error('A run id is required'))
    return this.cached('card', id, () => this.get(PLATFORM, `${API}/runs/${encodeURIComponent(id)}`))
  }

  compare(ids: string[]): Promise<unknown> {
    const list = (Array.isArray(ids) ? ids : []).map((x) => String(x).trim()).filter(Boolean)
    if (list.length < 2) return Promise.reject(new Error('Pick at least two runs to compare'))
    const qs = `ids=${list.map(encodeURIComponent).join(',')}`
    return this.cached('compare', qs, () => this.get(PLATFORM, `${API}/runs/compare?${qs}`))
  }

  api(path: string, fresh = false): Promise<unknown> {
    const p = String(path ?? '')
    if (!/^\/api\/[\w\-./?=&%,:]+$/.test(p)) return Promise.reject(new Error(`${p} isn’t a platform API path`))
    return this.cached('api', p, () => this.get(PLATFORM, p), fresh)
  }

  raw(path: string): Promise<unknown> {
    const p = String(path ?? '')
    if (!/^\/api\/[\w\-./?=&%,:]+$/.test(p)) return Promise.reject(new Error(`${p} isn’t a platform API path`))
    return this.get(PLATFORM, p, 60_000)
  }

  gates(project?: string): Promise<unknown> {
    const qs = project ? `?project=${encodeURIComponent(project)}` : ''
    return this.cached('gates', qs, () => this.get(PLATFORM, `${API}/gates${qs}`).then(summaryOnly))
  }

}
