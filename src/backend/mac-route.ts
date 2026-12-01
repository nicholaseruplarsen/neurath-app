import { spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { Agent, createServer, request, type ClientRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { encodeBridge } from '../shared/bridge'
import { onOtherHost } from './cross-host'
import { idleSlowed } from './window-idle'

export type MacRoute = 'tailscale' | 'tunnel'

export interface MacRouteHealth {
  ok: boolean
  at: string
  ms?: number
  error?: string
  degraded?: string
}

export interface MacRouteSwitch {
  at: string
  from: MacRoute | null
  to: MacRoute
  reason: string
}

export interface MacRouteView {
  route: MacRoute | null
  up: boolean
  since: string | null
  reason: string | null
  port: number
  tailscale: MacRouteHealth | null
  tunnel: MacRouteHealth | null
  switches: MacRouteSwitch[]
}

const NEURATH = () => process.env.HARNESS_MAC_ROUTE_DIR || join(homedir(), '.neurath')
const routeFile = () => join(NEURATH(), 'mac-route.json')
const logFile = () => join(NEURATH(), 'mac-route.log')
const macBridgeFile = () => join(NEURATH(), 'mac-bridge.json')
const pathFile = () => join(NEURATH(), 'mac-path.json')
const TOKEN_ENV = () => process.env.HARNESS_MAC_TUNNEL_TOKEN_FILE || join(homedir(), '.config', 'mac-tunnel', 'token.env')
const CLOUDFLARED = () => process.env.HARNESS_CLOUDFLARED || join(homedir(), '.local', 'bin', 'cloudflared')
const TUNNEL_HOST = () => process.env.HARNESS_MAC_TUNNEL_HOST || 'mac-neurath.menethil.eu'
const PROXY_PORT = () => Number(process.env.HARNESS_MAC_ROUTE_PORT) || 47333
const TUNNEL_PORT = () => Number(process.env.HARNESS_MAC_TUNNEL_PORT) || 47334
const CHECK_MS = () => Number(process.env.HARNESS_MAC_ROUTE_CHECK_MS) || 15_000
const PROBE_MS = 8_000
const SSH_CHANNEL_WARM_MS = () => Number(process.env.HARNESS_MAC_ROUTE_WARM_MS) || 3_500
const httpPool = new Agent({ keepAlive: true, maxFreeSockets: 8 })
const httpsPool = new HttpsAgent({ keepAlive: true, maxFreeSockets: 8 })
const FAILS_TO_LEAVE = 4
const OKS_TO_RETURN = 8
const MIN_DWELL_MS = 5 * 60_000
const TUNNEL_FAILS_TO_RESTART = 3
const PATH_STALE_MS = 3 * 60_000
const REFRESH_EVERY_MS = 2 * 60_000
const TUNNEL_SSH = () => process.env.HARNESS_MAC_TUNNEL_SSH || 'mac-tunnel'

const readJson = <T>(file: string): T | null => {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return null
  }
}
const alive = (pid: unknown): boolean => {
  if (typeof pid !== 'number') return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const now = () => new Date().toISOString()
const localBackend = (pid: number): number | null => {
  if (!pid || pid === process.pid) return pid || null
  try {
    return /node|electron|neurath/i.test(readFileSync(`/proc/${pid}/cmdline`, 'utf8')) ? pid : null
  } catch {
    return null
  }
}

function serviceToken(): { id: string; secret: string } | null {
  try {
    const env = Object.fromEntries(
      readFileSync(TOKEN_ENV(), 'utf8')
        .split('\n')
        .map((l) => /^\s*(?:export\s+)?([A-Z_]+)\s*=\s*["']?([^"'\s]*)["']?\s*$/.exec(l))
        .filter((m): m is RegExpExecArray => !!m)
        .map((m) => [m[1], m[2]])
    )
    return env.CF_ACCESS_CLIENT_ID && env.CF_ACCESS_CLIENT_SECRET ? { id: env.CF_ACCESS_CLIENT_ID, secret: env.CF_ACCESS_CLIENT_SECRET } : null
  } catch {
    return null
  }
}

export interface RouteState {
  route: MacRoute | null
  since: number
  fails: number
  oks: number
}
export interface RouteObs {
  at: number
  tsAnswers: boolean
  relayed: boolean
  tunnelOk: boolean
  sshGone: boolean
}
const pidFile = () => join(NEURATH(), 'mac-cloudflared.pid')

export function decideRoute(s: RouteState, o: RouteObs, why: { ts: string; tunnel: string; ms?: number } = { ts: 'down', tunnel: 'down' }): { state: RouteState; to?: MacRoute; reason?: string } {
  const tsGood = o.tsAnswers && !o.relayed
  const go = (to: MacRoute, reason: string) => ({ state: { route: to, since: o.at, fails: 0, oks: 0 }, to, reason })
  if (!s.route) {
    if (o.tsAnswers || !o.tunnelOk) return go('tailscale', o.tsAnswers ? `start: Tailscale answers${o.relayed ? ' (relayed)' : ''}` : 'start: neither road answers yet; waiting on Tailscale')
    return go('tunnel', `start: ${why.ts}`)
  }
  if (s.route === 'tailscale') {
    const fails = o.tsAnswers ? 0 : s.fails + 1
    if (!o.tsAnswers && o.tunnelOk && (fails >= FAILS_TO_LEAVE || o.sshGone)) return go('tunnel', o.sshGone ? why.ts : `${why.ts} (${fails} checks in a row)`)
    return { state: { ...s, fails, oks: 0 } }
  }
  const oks = tsGood ? s.oks + 1 : 0
  const fails = o.tunnelOk ? 0 : s.fails + 1
  if (tsGood && oks >= OKS_TO_RETURN && o.at - s.since >= MIN_DWELL_MS) return go('tailscale', `Tailscale is direct again and answered ${oks} checks in a row (${why.ms ?? '?'} ms)`)
  if (o.tsAnswers && fails >= FAILS_TO_LEAVE) return go('tailscale', `the tunnel failed ${fails} checks in a row (${why.tunnel}) while Tailscale answers${o.relayed ? ', relayed' : ''}`)
  return { state: { ...s, oks, fails } }
}

type Target = { port: number; https?: undefined } | { https: string; port?: undefined }
type TunnelVia = 'https' | 'tcp'

export class MacRouter {
  private route: MacRoute | null = null
  private since: string | null = null
  private reason: string | null = null
  private health: Record<MacRoute, MacRouteHealth | null> = { tailscale: null, tunnel: null }
  private fails = 0
  private oks = 0
  private sinceMs = 0
  private tunnelFails = 0
  private switches: MacRouteSwitch[] = []
  private token: string | null = null
  private server: Server | null = null
  private cloudflared: ChildProcess | null = null
  private cloudflaredWait = 2000
  private stopped = false
  private busy = false
  private refreshedAt = 0
  private timer: NodeJS.Timeout | null = null
  private warmer: NodeJS.Timeout | null = null
  private usedAt = 0
  private via: TunnelVia | null = null
  private access = serviceToken()

  constructor(private log: (line: string) => void = (l) => console.log(l)) {
    const prev = readJson<{ token?: string; route?: MacRoute }>(routeFile())
    if (prev?.token && /^[0-9a-f]{64}$/.test(prev.token)) this.token = prev.token
    this.switches = this.readSwitches()
  }

  start(): void {
    this.server = createServer((req, res) => this.forward(req, res))
    this.server.on('error', (e) => this.log(`mac-route: proxy on 127.0.0.1:${PROXY_PORT()}: ${e.message}`))
    this.server.listen(PROXY_PORT(), '127.0.0.1')
    process.once('exit', () => this.cloudflared?.kill())
    this.startCloudflared()
    setTimeout(() => void this.tick(), 3000).unref()
    this.timer = setInterval(idleSlowed(() => void this.tick()), CHECK_MS())
    this.timer.unref()
    this.warmer = setInterval(() => this.warm(), 1000)
    this.warmer.unref()
  }

  private warm(): void {
    if (this.busy || !this.route || Date.now() - this.usedAt < SSH_CHANNEL_WARM_MS()) return
    const target = this.target(this.route)
    if (target) void this.probe(target)
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    if (this.warmer) clearInterval(this.warmer)
    this.server?.close()
    this.cloudflared?.kill()
  }

  view(): MacRouteView {
    return { route: this.route, up: this.up(), since: this.since, reason: this.reason, port: PROXY_PORT(), tailscale: this.health.tailscale, tunnel: this.health.tunnel, switches: this.switches.slice(-20) }
  }

  private up(): boolean {
    return !!this.route && !!this.token && !!this.health[this.route]?.ok
  }

  private primary(): (Target & { live: boolean }) | null {
    const b = readJson<{ port?: number; token?: string; pid?: number }>(macBridgeFile())
    if (b?.token && /^[0-9a-f]{64}$/.test(b.token) && alive(b.pid) && b.token !== this.token) this.token = b.token
    const forced = Number(process.env.HARNESS_MAC_ROUTE_PRIMARY_PORT)
    if (forced) return { port: forced, live: true }
    return b?.port ? { port: b.port, live: alive(b.pid) } : null
  }

  private tunnelTarget(via: TunnelVia): Target | null {
    if (via === 'https') return this.access ? { https: TUNNEL_HOST() } : null
    return this.cloudflared ? { port: TUNNEL_PORT() } : null
  }

  private target(route: MacRoute): Target | null {
    if (route === 'tunnel') return this.via ? this.tunnelTarget(this.via) : null
    return this.primary()
  }

  private send(target: Target, path: string, method: string, headers: Record<string, string | string[] | undefined>, onRes: (res: IncomingMessage) => void): ClientRequest {
    this.usedAt = Date.now()
    if (target.port) return request({ host: '127.0.0.1', port: target.port, path, method, agent: httpPool, headers: { ...headers, host: `127.0.0.1:${target.port}` } }, onRes)
    return httpsRequest({ host: target.https, port: 443, servername: target.https, path, method, agent: httpsPool, headers: { ...headers, host: target.https, 'cf-access-client-id': this.access?.id, 'cf-access-client-secret': this.access?.secret } }, onRes)
  }

  private relayed(): string | null {
    const p = readJson<{ at?: string; path?: string | null; relay?: string | null }>(pathFile())
    if (!p?.at || Date.now() - Date.parse(p.at) > PATH_STALE_MS) return null
    return p.path === 'relay' ? `Tailscale has no direct path (relayed through ${p.relay || 'DERP'})` : null
  }

  private startCloudflared(): void {
    if (this.stopped || process.env.HARNESS_MAC_TUNNEL === '0') return
    const t = serviceToken()
    if (!t) {
      this.health.tunnel = { ok: false, at: now(), error: `no Access service token in ${TOKEN_ENV()}` }
      return
    }
    this.killStaleCloudflared()
    const began = Date.now()
    let err = ''
    const c = spawn(CLOUDFLARED(), ['access', 'tcp', '--hostname', TUNNEL_HOST(), '--url', `127.0.0.1:${TUNNEL_PORT()}`, '--loglevel', 'error'], {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...process.env, TUNNEL_SERVICE_TOKEN_ID: t.id, TUNNEL_SERVICE_TOKEN_SECRET: t.secret }
    })
    this.cloudflared = c
    try {
      if (c.pid) writeFileSync(pidFile(), String(c.pid))
    } catch {}
    this.log(`mac-route: started cloudflared access tcp (pid ${c.pid ?? '?'}) on 127.0.0.1:${TUNNEL_PORT()}`)
    c.stderr?.setEncoding('utf8').on('data', (d: string) => (err = (err + d).slice(-1000)))
    c.on('error', (e) => (err = e.message))
    c.on('exit', (code) => {
      if (this.cloudflared === c) this.cloudflared = null
      if (this.stopped) return
      this.cloudflaredWait = Date.now() - began > 60_000 ? 2000 : Math.min(this.cloudflaredWait * 2, 15_000)
      this.log(`mac-route: cloudflared exited (${code}); restarting in ${this.cloudflaredWait / 1000} s`)
      this.health.tunnel = { ok: false, at: now(), error: `cloudflared exited (${code}${err.trim() ? `: ${err.trim().split('\n').pop()}` : ''})` }
      setTimeout(() => this.startCloudflared(), this.cloudflaredWait).unref()
    })
  }

  private killStaleCloudflared(): void {
    const port = `127.0.0.1:${TUNNEL_PORT()}`
    const pids = new Set<number>()
    const recorded = Number(readJson<number>(pidFile()))
    if (recorded) pids.add(recorded)
    try {
      for (const d of readdirSync('/proc')) {
        if (!/^\d+$/.test(d)) continue
        try {
          const cmd = readFileSync(`/proc/${d}/cmdline`, 'utf8').split('\0')
          if (/cloudflared$/.test(cmd[0] ?? '') && cmd.includes('access') && cmd.includes(port)) pids.add(Number(d))
        } catch {}
      }
    } catch {}
    for (const pid of pids) {
      if (pid === this.cloudflared?.pid || !alive(pid)) continue
      try {
        if (!/cloudflared/.test(readFileSync(`/proc/${pid}/cmdline`, 'utf8'))) continue
        process.kill(pid, 'SIGTERM')
        this.log(`mac-route: stopped a stale cloudflared (pid ${pid}) holding ${port}`)
      } catch {}
    }
  }

  private superviseCloudflared(tunnelAnswers: boolean): void {
    if (!this.cloudflared) return
    this.tunnelFails = tunnelAnswers ? 0 : this.tunnelFails + 1
    if (this.tunnelFails < TUNNEL_FAILS_TO_RESTART) return
    this.tunnelFails = 0
    this.log(`mac-route: the tunnel failed ${TUNNEL_FAILS_TO_RESTART} checks both ways; restarting cloudflared access tcp`)
    this.cloudflaredWait = 1000
    this.cloudflared.kill()
  }

  private probe(target: Target | null, why: string | null = null): Promise<MacRouteHealth & { status?: number }> {
    const at = now()
    if (!target) return Promise.resolve({ ok: false, at, error: why ?? 'not running' })
    if (!this.token) return Promise.resolve({ ok: false, at, error: 'no bridge token yet (the Mac hasn’t connected since this backend started)' })
    const t = Date.now()
    const body = encodeBridge({ method: 'sentinel.ping', args: [], client: 'relay' })
    return new Promise((done) => {
      const req = this.send(
        target,
        '/call',
        'POST',
        { authorization: `Bearer ${this.token}`, origin: `http://127.0.0.1:${target.port ?? 47321}`, 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) },
        (res) => {
          let text = ''
          res.setEncoding('utf8').on('data', (d: string) => (text += d))
          res.on('end', () => {
            const local = localBackend(Number(/"pid":\s*(\d+)/.exec(text)?.[1]))
            const ok = res.statusCode === 200 && /"ok":\s*true/.test(text) && !local
            done({ ok, at, ms: Date.now() - t, status: res.statusCode, ...(ok ? {} : { error: local ? `answered by a backend on this machine (pid ${local}), not the Mac` : `${res.statusCode} ${text.slice(0, 120)}` }) })
          })
        }
      )
      req.setTimeout(PROBE_MS, () => req.destroy(new Error(`no answer in ${PROBE_MS / 1000} s`)))
      req.on('error', (e) => done({ ok: false, at, ms: Date.now() - t, error: e.message }))
      req.end(body)
    })
  }

  private async refreshKeyOverTunnelSsh(): Promise<void> {
    if (Date.now() - this.refreshedAt < REFRESH_EVERY_MS) return
    this.refreshedAt = Date.now()
    try {
      const token = (JSON.parse((await onOtherHost(TUNNEL_SSH(), 'cat ~/.neurath/bridge.json', { timeout: 40_000 })).toString('utf8')) as { token?: string }).token
      if (token && /^[0-9a-f]{64}$/.test(token) && token !== this.token) {
        this.token = token
        this.log('mac-route: took the Mac backend’s new bridge key over the tunnel')
      }
    } catch (e) {
      this.log(`mac-route: couldn’t read the Mac’s bridge key over ${TUNNEL_SSH()}: ${(e as Error).message.split('\n')[0]}`)
    }
  }

  async tick(): Promise<void> {
    if (this.busy || this.stopped) return
    this.busy = true
    try {
      const p = this.primary()
      const probeTunnel = async () => {
        const [h, c] = await Promise.all([this.probe(this.tunnelTarget('https'), `no Access service token in ${TOKEN_ENV()}`), this.probe(this.tunnelTarget('tcp'), 'cloudflared access tcp not running')])
        const pick: TunnelVia | null = h.ok ? 'https' : c.ok ? 'tcp' : null
        if (pick) this.via = pick
        if (this.token) this.superviseCloudflared(c.ok || h.ok)
        return pick === 'tcp' ? c : pick ? h : { ...h, error: `https: ${h.error}; access tcp: ${c.error}` }
      }
      const [ts, tn] = await Promise.all([this.probe(p && p.live ? p : null, p ? 'the Mac’s ssh into devbox is gone (live-remote exited)' : 'the Mac hasn’t connected over ssh (no mac-bridge.json)'), probeTunnel()])
      if (!ts.ok && !tn.ok && /wrong token|no bridge token/.test(tn.error ?? '')) {
        await this.refreshKeyOverTunnelSsh()
        Object.assign(tn, await probeTunnel())
      }
      const relayed = ts.ok ? this.relayed() : null
      this.health = { tailscale: relayed ? { ...ts, degraded: relayed } : ts, tunnel: tn }
      this.decide(ts.ok, !!relayed, tn.ok, p?.live === false)
      this.write()
    } catch (e) {
      this.log(`mac-route: check failed: ${(e as Error).message}`)
    } finally {
      this.busy = false
    }
  }

  private decide(tsAnswers: boolean, relayed: boolean, tunnelOk: boolean, sshGone: boolean): void {
    const tsWhy = relayed && tsAnswers ? (this.health.tailscale?.degraded ?? 'relayed') : `Tailscale link failed its check: ${this.health.tailscale?.error ?? 'no answer'}`
    const r = decideRoute(
      { route: this.route, since: this.sinceMs, fails: this.fails, oks: this.oks },
      { at: Date.now(), tsAnswers, relayed, tunnelOk, sshGone },
      { ts: tsWhy, tunnel: this.health.tunnel?.error ?? 'no answer', ms: this.health.tailscale?.ms }
    )
    if (r.to && r.reason) this.switchTo(r.to, r.reason)
    this.fails = r.state.fails
    this.oks = r.state.oks
  }

  private switchTo(to: MacRoute, reason: string): void {
    const s: MacRouteSwitch = { at: now(), from: this.route, to, reason }
    this.route = to
    this.since = s.at
    this.sinceMs = Date.now()
    this.reason = reason
    this.fails = 0
    this.oks = 0
    this.switches = [...this.switches, s].slice(-50)
    this.log(`mac-route: ${s.from ?? 'none'} → ${to}: ${reason}`)
    try {
      appendFileSync(logFile(), JSON.stringify(s) + '\n')
    } catch {}
  }

  private readSwitches(): MacRouteSwitch[] {
    try {
      return readFileSync(logFile(), 'utf8')
        .trim()
        .split('\n')
        .slice(-50)
        .map((l) => JSON.parse(l) as MacRouteSwitch)
    } catch {
      return []
    }
  }

  private write(): void {
    const file = routeFile()
    const v = { port: PROXY_PORT(), token: this.token, pid: process.pid, remote: true, up: this.up(), route: this.route, since: this.since, reason: this.reason, at: now(), tailscale: this.health.tailscale, tunnel: this.health.tunnel }
    try {
      writeFileSync(`${file}.${process.pid}`, JSON.stringify(v) + '\n', { mode: 0o600 })
      renameSync(`${file}.${process.pid}`, file)
    } catch (e) {
      this.log(`mac-route: can’t write ${file}: ${(e as Error).message}`)
    }
  }

  private forward(req: IncomingMessage, res: ServerResponse): void {
    const route = this.route
    const target = route ? this.target(route) : null
    if (!route || !target) {
      res.writeHead(503, { 'content-type': 'text/plain' }).end(`The Mac isn’t reachable over Tailscale (${this.health.tailscale?.error ?? 'unchecked'}) or the Cloudflare tunnel (${this.health.tunnel?.error ?? 'unchecked'}): it is asleep or Neurath is closed.`)
      return
    }
    const headers: Record<string, string | string[] | undefined> = { ...req.headers }
    delete headers.connection
    const out = this.send(target, req.url ?? '/', req.method ?? 'GET', headers, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers)
      r.pipe(res)
    })
    out.on('error', (e) => {
      if (res.headersSent) return void res.destroy()
      res.writeHead(502, { 'content-type': 'text/plain' }).end(`The Mac backend, over ${route === 'tunnel' ? 'the Cloudflare tunnel' : 'Tailscale'}: ${e.message}`)
      void this.tick()
    })
    res.once('close', () => out.destroy())
    req.pipe(out)
  }
}
