import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { AgentConfig } from './agent'
import { isRunnerBundle } from './runner-entry'

export const MCP_HTTP_FLAG = '--mcp-http'

interface Record {
  pid: number
  port: number
  bundle: string
  startedAt: string
  leaving?: boolean
}

const recordFile = (dir: string) => join(dir, 'mcp-http.json')
const tokenFile = (dir: string) => join(dir, 'mcp-http.token')
const lockDir = (dir: string) => join(dir, 'mcp-http.lock')
const spawnedFile = (dir: string) => join(dir, 'mcp-http.spawned')

const SPAWN_AGAIN_MS = 15_000
const CODE_CHECK_MS = 2000
const DRAIN_MAX_MS = 120_000
const BIND_TRIES_MS = 20_000
const BODY_MAX = 64 * 1024 * 1024

export function mcpHttpOn(dir: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.HARNESS_MCP_HTTP === '0') return false
  return !existsSync(join(dir, 'mcp-stdio'))
}

function read(dir: string): Record | null {
  try {
    return JSON.parse(readFileSync(recordFile(dir), 'utf8')) as Record
  } catch {
    return null
  }
}

function token(dir: string, create = false): string | null {
  try {
    return readFileSync(tokenFile(dir), 'utf8').trim() || null
  } catch {
    if (!create) return null
    const t = randomBytes(24).toString('hex')
    writeFileSync(tokenFile(dir), t, { mode: 0o600 })
    return t
  }
}

const checks = new Map<number, { at: number; is: boolean }>()

function isServer(pid: number): boolean {
  try {
    process.kill(pid, 0)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EPERM') return false
  }
  if (process.platform === 'linux')
    try {
      return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(MCP_HTTP_FLAG)
    } catch {
      return false
    }
  const kept = checks.get(pid)
  if (kept && Date.now() - kept.at < 10_000) return kept.is
  let is = false
  try {
    is = execFileSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8', timeout: 5000 }).includes(MCP_HTTP_FLAG)
  } catch {
  }
  checks.set(pid, { at: Date.now(), is })
  return is
}

export function mcpHttpEndpoint(config: AgentConfig, bundle: string): { url: string; token: string } | null {
  if (!mcpHttpOn(config.dir) || !isRunnerBundle(bundle)) return null
  const r = read(config.dir)
  const t = token(config.dir)
  if (r && t && !r.leaving && r.bundle === bundle && isServer(r.pid)) return { url: `http://127.0.0.1:${r.port}`, token: t }
  if (!r || r.bundle === bundle || !isServer(r.pid)) ensureMcpHttp(config, bundle)
  return null
}

export function ensureMcpHttp(config: AgentConfig, bundle: string): void {
  const dir = config.dir
  try {
    if (Date.now() - statSync(spawnedFile(dir)).mtimeMs < SPAWN_AGAIN_MS) return
  } catch {
  }
  const r = read(dir)
  if (r && !r.leaving && isServer(r.pid)) return
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(spawnedFile(dir), String(Date.now()))
    const out = openSync(join(dir, 'runner.log'), 'a')
    const child = spawn(process.env.HARNESS_ELECTRON_BIN || process.execPath, [bundle, MCP_HTTP_FLAG], {
      detached: true,
      stdio: ['ignore', out, out],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', HARNESS_AGENT_DIR: dir, HARNESS_AGENT_CWD: config.cwd, HARNESS_CLAUDE_BIN: config.claudeBin, HARNESS_AGENT_PERMISSION_MODE: config.permissionMode }
    })
    closeSync(out)
    child.unref()
  } catch (e) {
    console.error(`${new Date().toISOString()} mcp-http: couldn't start: ${(e as Error).message}`)
  }
}

const LOCK_STALE_MS = BIND_TRIES_MS + 10_000

async function lockedAsync(dir: string): Promise<boolean> {
  for (let i = 0; i < 20; i++) {
    try {
      mkdirSync(lockDir(dir))
      return true
    } catch {
      try {
        if (Date.now() - statSync(lockDir(dir)).mtimeMs > LOCK_STALE_MS) rmdirSync(lockDir(dir))
        else if (i > 0) return false
      } catch {
      }
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}

function unlock(dir: string): void {
  try {
    rmdirSync(lockDir(dir))
  } catch {
  }
}

const say = (s: string) => console.log(`${new Date().toISOString()} mcp-http ${process.pid}: ${s}`)

function body(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = []
    let n = 0
    req.on('data', (d: Buffer) => {
      n += d.length
      if (n > BODY_MAX) {
        reject(new Error('too large'))
        req.destroy()
      } else parts.push(d)
    })
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')))
    req.on('error', reject)
  })
}

export async function serveMcpHttp(): Promise<void> {
  const [{ agentConfig }, { tasksMcpHandler }] = await Promise.all([import('./agent'), import('./coordinator')])
  const config = agentConfig()
  const dir = config.dir
  const bundle = process.argv[1]
  const secret = token(dir, true)!
  const chats = new Map<string, { handle: (req: unknown) => Promise<unknown>; chain: Promise<unknown> }>()
  let inFlight = 0
  let leaving = false
  const reply = (res: ServerResponse, status: number, out?: unknown) => {
    const text = out === undefined ? '' : JSON.stringify(out)
    res.writeHead(status, { 'content-type': 'application/json', ...(leaving ? { connection: 'close' } : {}) })
    res.end(text)
  }
  const server: Server = createServer((req, res) => {
    const m = /^\/mcp\/([\w-]{1,80})\/?$/.exec(req.url ?? '')
    if (!m) return reply(res, 404, { error: 'no such path' })
    if (req.headers.authorization !== `Bearer ${secret}`) return reply(res, 401, { error: 'unauthorized' })
    if (req.method === 'DELETE') return reply(res, 200)
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST' })
      return res.end()
    }
    const chat = m[1]
    inFlight++
    void body(req)
      .then(async (text) => {
        let msg: unknown
        try {
          msg = JSON.parse(text)
        } catch {
          return reply(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
        }
        const batch = Array.isArray(msg) ? msg : [msg]
        const outs: unknown[] = []
        for (const one of batch) {
          if ((one as { method?: string })?.method === 'initialize' || !chats.has(chat)) chats.set(chat, { handle: tasksMcpHandler(chat, config), chain: Promise.resolve() })
          const c = chats.get(chat)!
          const done = c.chain.then(() => c.handle(one))
          c.chain = done.catch(() => undefined)
          const out = await done.catch((e: Error) => ({ jsonrpc: '2.0', id: (one as { id?: unknown })?.id ?? null, error: { code: -32603, message: e.message } }))
          if (out) outs.push(out)
        }
        if (!outs.length) return reply(res, 202)
        reply(res, 200, Array.isArray(msg) ? outs : outs[0])
      })
      .catch(() => reply(res, 400, { error: 'bad request' }))
      .finally(() => inFlight--)
  })
  server.keepAliveTimeout = 30_000
  if (!(await lockedAsync(dir))) return say('another server is starting; leaving')
  let port = 0
  try {
    const prev = read(dir)
    if (prev && prev.pid !== process.pid && !prev.leaving && isServer(prev.pid)) return say('another server is up; leaving')
    port = await new Promise<number>((resolve, reject) => {
      const until = Date.now() + BIND_TRIES_MS
      const tryBind = (want: number) => {
        server.once('error', (e: NodeJS.ErrnoException) => {
          if (e.code === 'EADDRINUSE' && Date.now() < until) return setTimeout(() => tryBind(want), 200)
          if (e.code === 'EADDRINUSE' && want) return tryBind(0)
          reject(e)
        })
        server.listen(want, '127.0.0.1', () => resolve((server.address() as { port: number }).port))
      }
      tryBind(prev?.port ?? 0)
    })
    writeFileSync(recordFile(dir), JSON.stringify({ pid: process.pid, port, bundle, startedAt: new Date().toISOString() } satisfies Record))
  } finally {
    unlock(dir)
  }
  say(`serving every chat's Neurath tools on 127.0.0.1:${port}`)
  const codeAt = (() => {
    try {
      const st = statSync(bundle)
      return `${st.size}:${st.mtimeMs}`
    } catch {
      return null
    }
  })()
  const leave = (why: string) => {
    if (leaving) return
    leaving = true
    say(`leaving: ${why}`)
    if (read(dir)?.pid === process.pid) writeFileSync(recordFile(dir), JSON.stringify({ pid: process.pid, port, bundle, startedAt: new Date().toISOString(), leaving: true } satisfies Record))
    server.close()
    server.closeIdleConnections()
    if (why === 'rebuilt code') {
      rmSync(spawnedFile(dir), { force: true })
      ensureMcpHttp(config, bundle)
    }
    const until = Date.now() + DRAIN_MAX_MS
    const wait = setInterval(() => {
      if (inFlight && Date.now() < until) return
      clearInterval(wait)
      process.exit(0)
    }, 100)
  }
  process.on('SIGTERM', () => leave('stopped'))
  process.on('SIGINT', () => leave('interrupted'))
  process.on('SIGHUP', () => undefined)
  setInterval(() => {
    if (leaving) return
    try {
      const st = statSync(bundle)
      if (codeAt && `${st.size}:${st.mtimeMs}` !== codeAt && Date.now() - st.mtimeMs > 5000) leave('rebuilt code')
    } catch {
    }
  }, CODE_CHECK_MS)
  await new Promise<void>(() => undefined)
}
