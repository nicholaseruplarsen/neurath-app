import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { Agent, request } from 'node:http'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { decodeBridge, encodeBridge } from '../shared/bridge'
import { ensureMaster, onHost, sshOptions, validHost } from './hosts'
import { traced } from './tracer'

const file = () => process.env.HARNESS_AWAY_FILE || join(homedir(), '.neurath', 'away.json')

export function awayHost(): string | null {
  try {
    const host = (JSON.parse(readFileSync(file(), 'utf8')) as { host?: string }).host
    return host && validHost(host) ? host : null
  } catch {
    return null
  }
}

export function taskHostFor(parent: { host?: string; hostFallback?: boolean; taskHost?: string | null } | undefined, ask?: string | null): { host: string | null; fallback: boolean } {
  const a = ask?.trim().toLowerCase()
  if (a === 'mac' || a === 'local') return { host: null, fallback: false }
  if (a) {
    if (!validHost(a)) throw new Error(`${ask} isn’t an ssh alias; give "mac" or a host such as devbox`)
    return { host: a, fallback: true }
  }
  if (parent?.taskHost !== undefined) return { host: parent.taskHost, fallback: !!parent.hostFallback }
  if (parent?.host) return { host: parent.host, fallback: !!parent.hostFallback }
  return process.env.HARNESS_AWAY === '1' ? { host: null, fallback: false } : { host: awayHost(), fallback: true }
}

export function setAwayHost(host: string | null): { host: string | null } {
  if (host && !validHost(host)) throw new Error(`${host} isn’t an ssh alias`)
  mkdirSync(dirname(file()), { recursive: true })
  writeFileSync(file(), JSON.stringify({ host }, null, 2))
  forgetTunnel()
  return { host: awayHost() }
}

interface Tunnel {
  host: string
  local: number
  remote: number
  token: string
}

export type AwayLane = 'away' | 'send' | 'send2' | 'upload' | 'hot'
const tunnels = new Map<AwayLane, Tunnel>()
const opening = new Map<AwayLane, Promise<Tunnel>>()

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = createServer()
    s.once('error', reject).listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port
      s.close(() => resolve(port))
    })
  })

function open(host: string, lane: AwayLane): Promise<Tunnel> {
  const t = tunnels.get(lane)
  if (t?.host === host) return Promise.resolve(t)
  let p = opening.get(lane)
  if (!p) {
    p = openLane(host, lane).finally(() => opening.delete(lane))
    opening.set(lane, p)
  }
  return p
}

async function openLane(host: string, lane: AwayLane): Promise<Tunnel> {
  const other = [...tunnels.entries()].find(([l, t]) => l !== lane && t.host === host)?.[1]
  const info = other?.host === host ? { port: other.remote, token: other.token } : (JSON.parse(String(await onHost(host, 'cat ~/.neurath/bridge.json', { timeout: 20_000 }))) as { port?: number; token?: string })
  if (!info.port || !info.token) throw new Error(`${host} has no away backend running (no bridge in ~/.neurath/bridge.json)`)
  const local = await freePort()
  await ensureMaster(host, lane)
  await new Promise<void>((resolve, reject) =>
    execFile('ssh', [...sshOptions(lane), '-O', 'forward', '-L', `127.0.0.1:${local}:127.0.0.1:${info.port}`, host], { timeout: 15_000 }, (err, _o, stderr) =>
      err ? reject(new Error(`ssh ${host}: ${String(stderr).trim() || err.message}`)) : resolve()
    )
  )
  const t = { host, local, remote: info.port, token: info.token }
  tunnels.set(lane, t)
  return t
}

export class AwayRefusal extends Error {}

export function forgetTunnel(lane?: AwayLane): void {
  if (lane) tunnels.delete(lane)
  else tunnels.clear()
}

const pools: Record<AwayLane, Agent> = {
  away: new Agent({ keepAlive: true, maxSockets: 8, timeout: 3000 }),
  send: new Agent({ keepAlive: true, maxSockets: 4, timeout: 3000 }),
  send2: new Agent({ keepAlive: true, maxSockets: 2, timeout: 3000 }),
  upload: new Agent({ keepAlive: true, maxSockets: 2, timeout: 3000 }),
  hot: new Agent({ keepAlive: true, maxSockets: 4, timeout: 3000 })
}
const LONG_POLLS = new Set(['agent.liveWait', 'agent.statusWait'])
const waitPool = new Agent({ keepAlive: true, maxSockets: 64, timeout: 30_000 })
const kbPool = new Agent({ keepAlive: true, maxSockets: 6, timeout: 3000 })
const poolFor = (method: string, lane: AwayLane): Agent => (LONG_POLLS.has(method) ? waitPool : method.startsWith('kb.') ? kbPool : pools[lane])

function post(t: Tunnel, method: string, args: unknown[], timeout: number, lane: AwayLane): Promise<unknown> {
  const pool = poolFor(method, lane)
  const body = encodeBridge({ method, args, client: 'relay' })
  return new Promise((resolve, reject) => {
    const origin = `127.0.0.1:${t.remote}`
    const req = request(
      { host: '127.0.0.1', port: t.local, path: '/call', method: 'POST', timeout, agent: pool, headers: { host: origin, origin: `http://${origin}`, authorization: `Bearer ${t.token}`, 'accept-encoding': 'gzip', 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          try {
            const raw = Buffer.concat(chunks)
            const text = (res.headers['content-encoding'] === 'gzip' ? gunzipSync(raw) : raw).toString('utf8')
            if (res.statusCode !== 200) return reject(new Error(`the away backend answered ${res.statusCode}: ${text.slice(0, 200)}`))
            const reply = decodeBridge(text) as { ok: boolean; value?: unknown; error?: string }
            if (reply.ok) resolve(reply.value)
            else reject(new AwayRefusal(reply.error ?? 'the away backend failed'))
          } catch (e) {
            reject(new Error(`the away backend’s answer couldn’t be read: ${(e as Error).message}`))
          }
        })
      }
    )
    req.on('timeout', () => req.destroy(new Error(`the away backend on ${t.host} didn’t answer in ${timeout / 1000}s`)))
    req.on('error', reject)
    req.end(body)
  })
}

const WARM_MS = 45_000
let usedAt = 0
let warming: NodeJS.Timeout | null = null

function keepSendLaneWarm() {
  usedAt = Date.now()
  warming ??= setInterval(() => {
    if (Date.now() - usedAt > 10 * 60_000) return
    void awayCall('away.status', [], 10_000, 'send').catch(() => undefined)
    void awayCall('away.status', [], 10_000, 'send2').catch(() => undefined)
  }, WARM_MS)
  warming.unref()
}

export function awayCall(method: string, args: unknown[] = [], timeout = 30_000, lane: AwayLane = 'away'): Promise<unknown> {
  return traced('link', `${awayHost() ?? 'away'} ${method}`, { lane }, () => awayCallUntraced(method, args, timeout, lane))
}

async function awayCallUntraced(method: string, args: unknown[], timeout: number, lane: AwayLane): Promise<unknown> {
  const host = awayHost()
  if (!host) throw new Error('No away backend is set (away.setHost)')
  if (lane === 'away') keepSendLaneWarm()
  const until = Date.now() + RIDE_OUT_MS
  for (let attempt = 0; ; attempt++) {
    try {
      return await post(await open(host, lane), method, args, timeout, lane)
    } catch (e) {
      if (!/ECONNREFUSED|ECONNRESET|socket hang up|no away backend|answered 401/.test((e as Error).message)) throw e
      const pause = Math.min(4_000, attempt * 1_000)
      if (Date.now() + pause > until) throw e
      forgetTunnel()
      if (pause) await new Promise((r) => setTimeout(r, pause))
    }
  }
}

const RIDE_OUT_MS = 30_000

let restarted: { at: string; why: string } | null = null
let lastTry = 0
const RESTART_EVERY_MS = 2 * 60_000

export async function reviveAway(why: string): Promise<boolean> {
  const host = awayHost()
  if (!host || Date.now() - lastTry < RESTART_EVERY_MS) return false
  lastTry = Date.now()
  try {
    const out = String(
      await onHost(host, `pgrep -f -- '[.]neurath-away/app/index.js' >/dev/null && echo running || { if [ -f ~/.config/systemd/user/neurath-away.service ]; then systemctl --user start neurath-away; else [ -x ~/.neurath-away/run.sh ] || { echo 'not deployed'; exit 0; }; setsid nohup ~/.neurath-away/run.sh </dev/null >/dev/null 2>&1 & fi; sleep 3; echo started; }`, { timeout: 30_000 })
    ).trim()
    if (out !== 'started') return false
    restarted = { at: new Date().toISOString(), why }
    forgetTunnel()
    console.log(`${restarted.at} the away backend on ${host} wasn’t running (${why}); started it again`)
    return true
  } catch {
    return false
  }
}

export async function awayStatus(): Promise<{ host: string | null; ok: boolean; error?: string; chats?: number; restarted: typeof restarted; at: string }> {
  const host = awayHost()
  const at = new Date().toISOString()
  if (!host) return { host, ok: false, error: 'off', restarted, at }
  try {
    const chats = (await awayCall('agent.chats', [], 15_000)) as unknown[]
    return { host, ok: true, chats: chats.length, restarted, at }
  } catch (e) {
    return { host, ok: false, error: (e as Error).message, restarted, at }
  }
}
