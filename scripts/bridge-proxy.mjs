import { existsSync, readFileSync } from 'node:fs'
import { request } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const bridgeFile = () => process.env.HARNESS_BRIDGE_FILE || join(homedir(), '.neurath', 'bridge.json')
const macBridgeFile = () => join(homedir(), '.neurath', 'mac-bridge.json')
const macRouteFile = () => join(homedir(), '.neurath', 'mac-route.json')

export function readBridge() {
  const mirrored = !process.env.HARNESS_BRIDGE_FILE && existsSync(macBridgeFile())
  for (const file of process.env.HARNESS_BRIDGE_FILE ? [bridgeFile()] : mirrored ? [macRouteFile(), macBridgeFile()] : [bridgeFile()]) {
    try {
      const b = JSON.parse(readFileSync(file, 'utf8'))
      if (file === macRouteFile() && (!b.up || !b.token)) continue
      process.kill(b.pid, 0)
      return b
    } catch {}
  }
  return null
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function awaitFreshMacBridge(ms = 60_000) {
  const end = Date.now() + ms
  let b = readBridge()
  while (!b && Date.now() < end) await sleep(1000), (b = readBridge())
  return b
}

export async function bridgeHasData(bridge, timeoutMs = 8_000) {
  const remote = !process.env.HARNESS_BRIDGE_FILE && existsSync(macBridgeFile())
  const first = await probe(bridge ?? (remote ? await awaitFreshMacBridge(10_000) : readBridge()), timeoutMs)
  if (!first || bridge || !remote || /no answer within/.test(first)) return first
  return probe(await awaitFreshMacBridge(10_000), timeoutMs)
}

async function probe(bridge, timeoutMs) {
  const where = !process.env.HARNESS_BRIDGE_FILE && existsSync(macBridgeFile()) ? 'Mac backend' : 'backend'
  if (!bridge) return `no data from ${where}: ${where === 'Mac backend' ? 'the Mac isn’t connected (its live mirror feed is gone)' : 'no running backend has the browser bridge'}`
  try {
    const r = await fetch(`http://127.0.0.1:${bridge.port}/call`, {
      method: 'POST',
      headers: { authorization: `Bearer ${bridge.token}`, origin: `http://127.0.0.1:${bridge.port}`, 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'projects.list', args: [] }),
      signal: AbortSignal.timeout(timeoutMs)
    })
    if (!r.ok) return `no data from ${where}: the bridge answered ${r.status} ${(await r.text()).slice(0, 120)}`
    const reply = await r.json()
    if (!reply.ok) return `no data from ${where}: ${reply.error}`
    if (!reply.value?.ok || !reply.value.projects?.length) return `no data from ${where}: it lists no projects (${reply.value?.reason ?? 'empty'})`
    return null
  } catch (e) {
    return `no data from ${where}: ${e.name === 'TimeoutError' ? `no answer within ${timeoutMs / 1000} s` : e.message}`
  }
}

export const bridgeProxy = () => ({
  name: 'neurath-bridge',
  configureServer(server) {
    server.middlewares.use('/__bridge', proxy)
  }
})

function proxy(req, res) {
  const bridge = readBridge()
  if (!bridge) {
    res.writeHead(503, { 'content-type': 'text/plain' }).end('No running Neurath backend has the browser bridge')
    return
  }
  const headers = { host: `127.0.0.1:${bridge.port}` }
  for (const h of ['authorization', 'content-type', 'content-length', 'origin']) if (req.headers[h]) headers[h] = req.headers[h]
  if (headers.origin) headers.origin = headers.origin.replace(/^https:\/\/(127\.0\.0\.1|localhost):/, 'http://$1:')
  if (req.url !== '/call') return forward(bridge, req, res, headers, null, false)
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks)
    forward(bridge, req, res, headers, body, READ_ONLY.test(/"method"\s*:\s*"([^"]+)"/.exec(body.toString('utf8', 0, 200))?.[1] ?? ''))
  })
}

const READ_ONLY = /^(poll\.(ifChanged|batch)|config|[\w]+\.(list|read|view|get|status|card|commands|chats|icons|fonts|me|path|files|graph|active|config|devFollow))$/

function forward(bridge, req, res, headers, body, retry) {
  let closed = false
  const out = request({ host: '127.0.0.1', port: bridge.port, path: req.url, method: req.method, headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, { 'content-type': r.headers['content-type'] ?? 'text/plain', 'cache-control': 'no-store' })
    res.flushHeaders()
    r.pipe(res)
  })
  out.on('error', (e) => {
    if (res.headersSent) return res.destroy()
    if (retry && !closed && /socket hang up|ECONNRESET/.test(e.message)) return void setTimeout(() => !closed && forward(readBridge() ?? bridge, req, res, headers, body, false), 250)
    res.writeHead(502, { 'content-type': 'text/plain' }).end(`The backend bridge: ${e.message}`)
  })
  res.once('close', () => {
    closed = true
    out.destroy()
  })
  if (body) out.end(body)
  else req.pipe(out)
}
