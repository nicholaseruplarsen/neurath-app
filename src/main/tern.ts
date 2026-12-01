import { spawn, type ChildProcess } from 'node:child_process'
import { accessSync, closeSync, constants, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { TernMode, TernStatus } from '../shared/tern'

const START_TIMEOUT_MS = 10_000
const SOCKET_PATH_MAX = 103

export function findTern(env: NodeJS.ProcessEnv): string | null {
  const home = env.HOME || homedir()
  const candidates = env.HARNESS_TERN_BIN
    ? [env.HARNESS_TERN_BIN]
    : [
        '/Applications/Tern.app/Contents/MacOS/tern',
        join(home, 'Applications/Tern.app/Contents/MacOS/tern'),
        ...(env.PATH ?? '').split(delimiter).filter(Boolean).map((d) => join(d, 'tern'))
      ]
  for (const bin of candidates) {
    try {
      accessSync(bin, constants.X_OK)
      return bin
    } catch {
    }
  }
  return null
}

export class TernWorkspace {
  private current: TernStatus
  private starting: Promise<TernStatus> | null = null
  private server: ChildProcess | null = null
  readonly dir: string

  constructor(
    private readonly env: NodeJS.ProcessEnv,
    hidden: boolean
  ) {
    this.dir = env.HARNESS_TERN_DIR || join(env.HOME || homedir(), '.neurath', 'tern')
    const off =
      env.HARNESS_TERN === '0'
        ? 'turned off by HARNESS_TERN=0'
        : env.HARNESS_DEMO === '1'
          ? 'demo mode shows the file explorer'
          : hidden && env.HARNESS_TERN !== '1'
            ? 'test windows leave Tern off unless HARNESS_TERN=1'
            : null
    this.current = off ? { state: 'off', reason: off } : { state: 'starting' }
  }

  mode(): TernMode {
    try {
      return readFileSync(join(this.dir, 'mode'), 'utf8').trim() === 'separate' ? 'separate' : 'shared'
    } catch {
      return 'shared'
    }
  }

  async setMode(mode: TernMode): Promise<TernStatus> {
    mkdirSync(this.dir, { recursive: true })
    writeFileSync(join(this.dir, 'mode'), mode)
    if (this.current.state === 'off') return this.current
    if (this.starting) await this.starting
    this.stopServer()
    this.current = { state: 'starting' }
    return this.start()
  }

  status(): TernStatus {
    if (this.current.state === 'starting' && !this.starting) void this.start()
    return this.current
  }

  start(): Promise<TernStatus> {
    if (this.current.state === 'off' || this.current.state === 'live') return Promise.resolve(this.current)
    this.starting ??= this.bringUp().then(
      (s) => this.settle(s),
      (e: Error) => this.settle({ state: 'failed', error: e.message })
    )
    return this.starting
  }

  retry(): Promise<TernStatus> {
    if (this.current.state === 'off') return Promise.resolve(this.current)
    if (this.starting) return this.starting
    this.stopServer()
    this.current = { state: 'starting' }
    return this.start()
  }

  stop(): void {
    this.stopServer()
  }

  private settle(s: TernStatus): TernStatus {
    this.starting = null
    this.current = s
    if (s.state !== 'live') this.stopServer()
    return s
  }

  private stopServer(): void {
    const s = this.server
    this.server = null
    if (s && s.exitCode === null && s.signalCode === null) s.kill('SIGTERM')
  }

  private async bringUp(): Promise<TernStatus> {
    const bin = findTern(this.env)
    if (!bin) {
      return {
        state: 'unavailable',
        reason: this.env.HARNESS_TERN_BIN ? `${this.env.HARNESS_TERN_BIN} isn't an executable` : 'Tern is not installed (no /Applications/Tern.app, and no tern on PATH)'
      }
    }
    const mode = this.mode()
    const socket = mode === 'separate' ? join(this.dir, 'daemon.sock') : null
    if (socket && Buffer.byteLength(socket) > SOCKET_PATH_MAX) return { state: 'unavailable', reason: `the daemon's socket path is too long for a Unix socket: ${socket}` }
    mkdirSync(mode === 'separate' ? join(this.dir, 'config') : this.dir, { recursive: true })
    const env = this.ternEnv(socket)

    const version = await run(bin, ['--version'], env).then(
      (r) => (r.code === 0 ? r.out.trim() : null),
      () => null
    )
    if (!version) return { state: 'unavailable', reason: `${bin} would not run` }

    if (!(await this.daemonUp(bin, env))) {
      const log = openSync(join(this.dir, 'daemon.log'), 'a')
      try {
        const d = spawn(bin, socket ? ['daemon', '--socket', socket] : ['daemon'], { env, detached: true, stdio: ['ignore', log, log] })
        d.on('error', () => undefined)
        d.unref()
        if (d.pid && socket) writeFileSync(join(this.dir, 'daemon.pid'), String(d.pid))
      } finally {
        closeSync(log)
      }
      const until = Date.now() + START_TIMEOUT_MS
      while (!(await this.daemonUp(bin, env))) {
        if (Date.now() > until) return { state: 'failed', error: `Tern's session daemon didn't start (log: ${join(this.dir, 'daemon.log')})` }
        await sleep(200)
      }
    }

    const url = await this.serve(bin, env)
    const origin = new URL(url).origin
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
      this.stopServer()
      return { state: 'failed', error: `Tern's web server is not on this machine: ${origin}` }
    }
    return { state: 'live', url, origin, version, mode }
  }

  private serve(bin: string, env: NodeJS.ProcessEnv): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn(bin, ['web', 'serve', '--listen', '127.0.0.1:0', '--token', join(this.dir, 'web.token')], { env, stdio: ['ignore', 'pipe', 'pipe'] })
      this.server = child
      let out = ''
      let err = ''
      let ready = false
      const timer = setTimeout(() => fail(`Tern's web server didn't report an address within ${START_TIMEOUT_MS / 1000} s`), START_TIMEOUT_MS)
      const fail = (message: string) => {
        clearTimeout(timer)
        if (this.server === child) this.stopServer()
        reject(new Error(message))
      }
      child.on('error', (e) => fail(`Tern's web server could not start: ${e.message}`))
      child.stderr.on('data', (b: Buffer) => (err = (err + b.toString()).slice(-2000)))
      child.stdout.on('data', (b: Buffer) => {
        if (ready) return
        out += b.toString()
        for (const line of out.split('\n')) {
          try {
            const { url } = JSON.parse(line) as { url?: string }
            if (typeof url !== 'string') continue
            ready = true
            clearTimeout(timer)
            return resolve(url)
          } catch {
          }
        }
      })
      child.on('exit', (code, signal) => {
        const why = lastLine(err) || (signal ? `stopped by ${signal}` : `exit code ${code}`)
        if (!ready) return fail(`Tern's web server stopped: ${why}`)
        if (this.server === child) {
          this.server = null
          this.current = { state: 'failed', error: `Tern's web server stopped: ${why}` }
        }
      })
    })
  }

  private async daemonUp(bin: string, env: NodeJS.ProcessEnv): Promise<boolean> {
    return run(bin, ['ls', '--json'], env).then(
      (r) => r.code === 0,
      () => false
    )
  }

  private ternEnv(socket: string | null): NodeJS.ProcessEnv {
    const env = Object.fromEntries(Object.entries(this.env).filter(([k]) => !k.startsWith('TERN_') && !k.startsWith('ELECTRON_')))
    return socket ? { ...env, TERN_CONFIG_DIR: join(this.dir, 'config'), TERN_DAEMON_SOCKET: socket } : env
  }
}

function run(bin: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve, reject) => {
    const c = spawn(bin, args, { env, stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    const t = setTimeout(() => c.kill('SIGKILL'), 5000)
    c.stdout.on('data', (b: Buffer) => (out += b.toString()))
    c.on('error', (e) => {
      clearTimeout(t)
      reject(e)
    })
    c.on('exit', (code) => {
      clearTimeout(t)
      resolve({ code, out })
    })
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const lastLine = (s: string) => s.trim().split('\n').pop()?.trim() ?? ''
