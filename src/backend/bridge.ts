import { randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { parsePreview, watchPreview } from '../main/preview'
import { decodeBridge, encodeBridge, type BridgeEvent, type BridgeInfo } from '../shared/bridge'
import type { HistoryCaller } from '../shared/history'

const MAX_BODY = 64 * 1024 * 1024
const UI_READS = new Set(['ui.state', 'ui.settings', 'ui.screenshot', 'ui.look'])
const HEARTBEAT_MS = 20_000
const LOCAL_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost):\d+$/
const PORT = Number(process.env.HARNESS_BRIDGE_PORT) || 47321
const SSH_FORWARD_IDLE_MS = 30_000
const COOKIE = 'neurath_bridge'
const GZIP_FROM_BYTES = 16 * 1024

export function bridgeFile(): string {
  return process.env.HARNESS_BRIDGE_FILE || join(homedir(), '.neurath', 'bridge.json')
}

function previous(file: string): Partial<BridgeInfo> {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
}

let running: Server | null = null

export function stopBridge(): Promise<void> {
  const server = running
  running = null
  if (!server) return Promise.resolve()
  return new Promise((resolve) => {
    server.close(() => resolve())
    server.closeAllConnections()
    setTimeout(resolve, 500).unref()
  })
}

export function startBridge(dispatch: (method: string, args: unknown[], caller?: HistoryCaller) => Promise<unknown>): void {
  const file = bridgeFile()
  const old = previous(file)
  const token = typeof old.token === 'string' && /^[0-9a-f]{64}$/.test(old.token) ? old.token : randomBytes(32).toString('hex')
  const secret = Buffer.from(`Bearer ${token}`)
  const url = () => `http://127.0.0.1:${port}/?bridge=${token}`
  let port = 0

  const hostOk = (req: IncomingMessage) => /^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '')
  const same = (given: string) => {
    const b = Buffer.from(given)
    return b.length === secret.length && timingSafeEqual(b, secret)
  }
  const authorized = (req: IncomingMessage) => {
    if (!hostOk(req)) return 'wrong host'
    if (!LOCAL_ORIGIN.test(req.headers.origin ?? '')) return 'wrong origin'
    const own = req.headers.origin === `http://127.0.0.1:${port}` || req.headers.origin === `http://localhost:${port}`
    if (!same(req.headers.authorization ?? '') && !(own && cookieOk(req))) return 'wrong token'
    return null
  }
  const cookieOk = (req: IncomingMessage) => {
    const c = /(?:^|;\s*)neurath_bridge=([0-9a-f]{64})/.exec(req.headers.cookie ?? '')?.[1]
    return !!c && same(`Bearer ${c}`)
  }

  const subscribers = new Set<ServerResponse>()
  let stopWatching: (() => void) | null = null
  let last: BridgeEvent[] = []
  const send = (e: BridgeEvent) => {
    last = [...last.filter((x) => x.type !== e.type), e]
    for (const res of subscribers) res.write(JSON.stringify(e) + '\n')
  }
  const subscribe = (res: ServerResponse) => {
    res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' })
    res.flushHeaders()
    subscribers.add(res)
    for (const e of last) res.write(JSON.stringify(e) + '\n')
    const beat = setInterval(() => res.write('{"type":"beat"}\n'), HEARTBEAT_MS)
    res.on('close', () => {
      clearInterval(beat)
      subscribers.delete(res)
      if (subscribers.size || !stopWatching) return
      stopWatching()
      stopWatching = null
      last = []
    })
    if (stopWatching) return
    stopWatching = watchPreview(process.env.HARNESS_PREVIEW_FILE || join(homedir(), '.neurath', 'preview.json'), (p) => send({ type: 'preview', value: p }))
  }

  const server = createServer((req, res) => {
    if (req.method === 'GET' || req.method === 'HEAD') return page(req, res)
    const refused = authorized(req)
    if (refused) {
      res.writeHead(refused === 'wrong token' ? 401 : 403, { 'content-type': 'text/plain' }).end(refused)
      return
    }
    if (req.method !== 'POST') return void res.writeHead(405).end()
    const path = req.url?.replace(/^\/__bridge/, '')
    if (path === '/events') return subscribe(res)
    if (path !== '/call') return void res.writeHead(404).end()
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        res.writeHead(413).end('too large')
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', async () => {
      if (res.writableEnded) return
      let reply: { ok: true; value: unknown } | { ok: false; error: string }
      try {
        const { method, args, client, agent } = decodeBridge(Buffer.concat(chunks).toString('utf8')) as { method: unknown; args: unknown; client?: unknown; agent?: unknown }
        if (typeof method !== 'string' || !Array.isArray(args)) throw new Error('A bridge call needs a method name and an argument list')
        const caller: HistoryCaller = typeof agent === 'string' && agent ? { agent } : { client: client === 'phone' || client === 'browser' || client === 'headless' || client === 'relay' ? client : undefined }
        if (client === 'headless' && method === 'ui.run' && !UI_READS.has(String(args[0]))) throw new Error(`A headless browser can’t run ${String(args[0])}: it would change Owner’s window`)
        if (method === 'ui.run' && !UI_READS.has(String(args[0])) && !caller.agent && caller.client !== 'phone' && caller.client !== 'relay') {
          throw new Error(`${String(args[0])} changes Owner’s window, so the call must say which chat makes it: add "agent": "<your chat id>" to the bridge call body (app_call does this for you). Unnamed calls showed in History as his own and switched his screen with no one to ask.`)
        }
        reply = { ok: true, value: await dispatch(method, args, caller) }
      } catch (err) {
        reply = { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
      const body = encodeBridge(reply)
      const head = { 'content-type': 'application/json', 'cache-control': 'no-store' }
      if (body.length < GZIP_FROM_BYTES || !/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) return void res.writeHead(200, head).end(body)
      res.writeHead(200, { ...head, 'content-encoding': 'gzip', vary: 'accept-encoding' }).end(gzipSync(body, { level: 1 }))
    })
  })

  const page = (req: IncomingMessage, res: ServerResponse) => {
    const plain = (status: number, text: string) => void res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }).end(text)
    if (!hostOk(req)) return plain(403, 'wrong host')
    const asked = new URL(req.url ?? '/', 'http://x').searchParams.get('bridge')
    const keyed = asked !== null && same(`Bearer ${asked}`)
    if (!keyed && !cookieOk(req)) {
      return plain(401, 'Open Neurath’s browser address with its key once (this browser remembers it for a year): Settings → Copy browser link in the Neurath window, or `url` in ~/.neurath/bridge.json.')
    }
    const target = renderer()
    if (!target) return plain(503, 'Neurath’s dev preview isn’t running, so there is no renderer to show (never the release’s). It restarts by itself within a minute while the Neurath app runs (scripts/keep-dev.mjs); reload then.')
    const to = new URL(target)
    const out = request({ host: to.hostname, port: to.port, path: req.url, method: req.method, headers: { host: to.host, accept: req.headers.accept ?? '*/*' } }, (r) => {
      const headers = { ...r.headers }
      if (keyed) headers['set-cookie'] = [`${COOKIE}=${asked}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`]
      res.writeHead(r.statusCode ?? 502, headers)
      r.pipe(res)
    })
    out.on('error', (e) => (res.headersSent ? res.destroy() : plain(502, `The renderer server: ${e.message}`)))
    res.on('close', () => out.destroy())
    out.end()
  }

  const publish = () => {
    port = (server.address() as AddressInfo).port
    const info: BridgeInfo = { port, token, pid: process.pid, url: url() }
    mkdirSync(join(file, '..'), { recursive: true })
    const tmp = `${file}.${process.pid}`
    writeFileSync(tmp, JSON.stringify(info) + '\n', { mode: 0o600 })
    renameSync(tmp, file)
  }
  const wanted = PORT
  let tries = 0
  server.on('error', (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EADDRINUSE' || server.listening) return void console.error('browser bridge:', e.message)
    if (++tries < 20) setTimeout(() => server.listen(wanted, '127.0.0.1'), 250)
    else server.listen(0, '127.0.0.1')
  })
  server.keepAliveTimeout = SSH_FORWARD_IDLE_MS
  server.on('listening', publish)
  server.listen(wanted, '127.0.0.1')
  server.unref()
  running = server
}

export function renderer(): string | null {
  let text = ''
  try {
    text = readFileSync(process.env.HARNESS_PREVIEW_FILE || join(homedir(), '.neurath', 'preview.json'), 'utf8')
  } catch {}
  const release = process.env.HARNESS_START_DEV === '0' || !!process.env.HARNESS_PREVIEW_FILE
  return parsePreview(text)?.url ?? (release ? (process.env.ELECTRON_RENDERER_URL ?? null) : null)
}

export function bridgeLink(): string | null {
  const info = previous(bridgeFile()) as Partial<BridgeInfo>
  if (typeof info.url !== 'string' || typeof info.pid !== 'number') return null
  try {
    process.kill(info.pid, 0)
    return info.url
  } catch {
    return null
  }
}
