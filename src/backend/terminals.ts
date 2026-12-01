import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, mkdirSync, openSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import type { Writable } from 'node:stream'
import { PTY_PROTOCOL, ptyHostDir, ptyHostSocket, type PtyReply, type PtyRequest } from './pty-protocol'
import { isRunnerBundle, runnerBundle } from './runner-entry'

const KEEP = 2 * 1024 * 1024
const ABANDONED_MS = 60_000
const SWEEP_MS = 60_000
export const HOSTED_KEEP_MS = 24 * 3600_000

interface Term {
  keepMs: number
  child: ChildProcess
  sizes: Writable | null
  waiting: Set<() => void>
  out: string
  base: number
  exit: number | null | undefined
  readAt: number
  outAt: number
  inAt: number
  enters: { at: number; out: number }[]
}

export interface TermRead {
  data: string
  next: number
  exit?: number | null
  missing?: true
}

export interface TermTail {
  data: string
  from: number
  next: number
  pid: number | undefined
  outAt: number
  inAt: number
  enters: { at: number; out: number }[]
  running: boolean
}

export interface OpenOptions {
  env?: NodeJS.ProcessEnv
  cwd?: string
  resizable?: boolean
  keepMs?: number
}

const WAIT_MAX = 20_000

export class TermStore {
  private terms = new Map<string, Term>()

  constructor(closeOnExit: boolean) {
    setInterval(() => {
      for (const [id, t] of this.terms) if (Date.now() - t.readAt > t.keepMs) this.close(id)
    }, SWEEP_MS).unref()
    if (closeOnExit)
      process.on('exit', () => {
        for (const id of this.terms.keys()) this.close(id)
      })
  }

  get size(): number {
    return this.terms.size
  }

  open(command: string, args: string[], opts: OpenOptions = {}, id: string = randomUUID()): string {
    const child = spawn(command, args, { stdio: opts.resizable ? ['pipe', 'pipe', 'pipe', 'pipe'] : ['pipe', 'pipe', 'pipe'], env: opts.env, cwd: opts.cwd })
    const t: Term = { keepMs: Number(opts.keepMs) > 0 ? Number(opts.keepMs) : ABANDONED_MS, child, sizes: opts.resizable ? (child.stdio[3] as Writable) : null, waiting: new Set(), out: '', base: 0, exit: undefined, readAt: Date.now(), outAt: 0, inAt: 0, enters: [] }
    t.sizes?.on('error', () => {})
    child.stdin!.on('error', () => {})
    const wake = () => {
      for (const w of t.waiting) w()
      t.waiting.clear()
    }
    child.stdout!.setEncoding('utf8')
    child.stderr!.setEncoding('utf8')
    const add = (d: string) => {
      t.out += d
      t.outAt = Date.now()
      if (t.out.length > KEEP) {
        const drop = t.out.length - KEEP
        t.out = t.out.slice(drop)
        t.base += drop
      }
      wake()
    }
    child.stdout!.on('data', add)
    child.stderr!.on('data', add)
    child.on('error', (e) => {
      add(`\r\n${e.message}\r\n`)
      t.exit = null
      wake()
    })
    child.on('close', (code) => {
      t.exit = code
      wake()
    })
    this.terms.set(id, t)
    return id
  }

  async read(id: string, from: number, wait = 0): Promise<TermRead> {
    const t = this.terms.get(id)
    if (t && wait > 0 && t.exit === undefined && t.base + t.out.length <= from) {
      t.readAt = Date.now()
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, Math.min(wait, WAIT_MAX))
        function done() {
          clearTimeout(timer)
          t!.waiting.delete(done)
          resolve()
        }
        t.waiting.add(done)
      })
    }
    return this.readNow(id, from)
  }

  private readNow(id: string, from: number): TermRead {
    const t = this.terms.get(id)
    if (!t) return { data: '', next: from, exit: null, missing: true }
    t.readAt = Date.now()
    const start = Math.max(from, t.base)
    const data = t.out.slice(start - t.base)
    const next = t.base + t.out.length
    if (t.exit !== undefined && !data) this.terms.delete(id)
    return t.exit === undefined ? { data, next } : { data, next, exit: t.exit }
  }

  write(id: string, data: string): void {
    const t = this.terms.get(id)
    if (t && t.exit === undefined) {
      t.inAt = Date.now()
      if (data.includes('\r')) {
        t.enters.push({ at: t.inAt, out: t.base + t.out.length })
        if (t.enters.length > 50) t.enters.shift()
      }
      t.child.stdin!.write(data)
    }
  }

  tail(id: string, bytes: number): TermTail | null {
    const t = this.terms.get(id)
    if (!t) return null
    const data = t.out.length > bytes ? t.out.slice(-bytes) : t.out
    const next = t.base + t.out.length
    return { data, from: next - data.length, next, pid: t.child.pid, outAt: t.outAt, inAt: t.inAt, enters: t.enters, running: t.exit === undefined }
  }

  resize(id: string, cols: number, rows: number): void {
    const t = this.terms.get(id)
    if (t?.sizes && t.exit === undefined && cols > 0 && rows > 0) t.sizes.write(`${Math.round(cols)} ${Math.round(rows)}\n`)
  }

  close(id: string): void {
    const t = this.terms.get(id)
    if (!t) return
    this.terms.delete(id)
    for (const w of t.waiting) w()
    if (t.exit === undefined) t.child.kill('SIGTERM')
  }
}

type Ask = PtyRequest extends infer R ? (R extends { n: number } ? Omit<R, 'n'> : never) : never

export class Terminals {
  private sock: Socket | null = null
  private dialing: Promise<Socket> | null = null
  private n = 0
  private waiting = new Map<number, (r: PtyReply) => void>()
  private buf = ''
  private local: TermStore | null = null
  private localIds = new Set<string>()

  constructor(private dir: string = ptyHostDir(), private bundle: string = runnerBundle()) {}

  private connectOnce(path: string): Promise<Socket | null> {
    return new Promise((resolve) => {
      const s = connect(path)
      s.once('connect', () => resolve(s))
      s.once('error', () => resolve(null))
    })
  }

  private start(): void {
    if (!isRunnerBundle(this.bundle)) throw new Error(`no runner.js beside ${this.bundle} to start the terminal host from`)
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const out = openSync(`${this.dir}/host.log`, 'a')
    const env: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    const child = spawn(process.env.HARNESS_ELECTRON_BIN || process.execPath, [this.bundle, '--pty-host', this.dir], { detached: true, stdio: ['ignore', out, out], env, cwd: '/' })
    closeSync(out)
    child.unref()
  }

  private async dial(): Promise<Socket> {
    if (this.sock && !this.sock.destroyed) return this.sock
    if (this.dialing) return this.dialing
    this.dialing = (async () => {
      const path = ptyHostSocket(this.dir)
      let s = await this.connectOnce(path)
      if (!s) {
        this.start()
        for (let i = 0; i < 100 && !s; i++) {
          await new Promise((r) => setTimeout(r, 50))
          s = await this.connectOnce(path)
        }
      }
      if (!s) throw new Error('the terminal host didn’t start')
      s.setEncoding('utf8')
      s.on('data', (d: string) => {
        this.buf += d
        let nl
        while ((nl = this.buf.indexOf('\n')) >= 0) {
          const r = JSON.parse(this.buf.slice(0, nl)) as PtyReply
          this.buf = this.buf.slice(nl + 1)
          this.waiting.get(r.n)?.(r)
          this.waiting.delete(r.n)
        }
      })
      s.on('error', () => {})
      s.on('close', () => {
        if (this.sock === s) this.sock = null
        this.buf = ''
        for (const [n, w] of this.waiting) w({ n, ok: false, error: 'the terminal host closed its connection' })
        this.waiting.clear()
      })
      s.unref()
      this.sock = s
      return s
    })().finally(() => (this.dialing = null))
    return this.dialing
  }

  private async ask<T>(req: Ask): Promise<T> {
    const s = await this.dial()
    const n = ++this.n
    const reply = new Promise<PtyReply>((resolve) => this.waiting.set(n, resolve))
    s.ref()
    s.write(`${JSON.stringify({ ...req, n })}\n`)
    const r = await reply
    if (!this.waiting.size) s.unref()
    if (!r.ok) throw new Error(r.error)
    return r.value as T
  }

  private store(): TermStore {
    return (this.local ??= new TermStore(true))
  }

  async open(command: string, args: string[], opts: OpenOptions = {}): Promise<string> {
    const env = Object.fromEntries(Object.entries(opts.env ?? process.env).filter(([k, v]) => v !== undefined && k !== 'ELECTRON_RUN_AS_NODE')) as Record<string, string>
    try {
      return await this.ask<string>({ op: 'open', command, args, cwd: opts.cwd, env, resizable: !!opts.resizable, keepMs: opts.keepMs ?? HOSTED_KEEP_MS })
    } catch (e) {
      console.error(`[terminals] the pty host (protocol ${PTY_PROTOCOL}) failed, so this terminal ends with the backend: ${(e as Error).message}`)
      const id = this.store().open(command, args, opts)
      this.localIds.add(id)
      return id
    }
  }

  read(id: string, from: number, wait = 0): Promise<TermRead> {
    if (this.localIds.has(id)) return this.store().read(id, from, wait)
    return this.ask<TermRead>({ op: 'read', id, from, wait })
  }

  async write(id: string, data: string): Promise<void> {
    if (this.localIds.has(id)) return this.store().write(id, data)
    await this.ask({ op: 'write', id, data })
  }

  async tail(id: string, bytes: number): Promise<TermTail | null> {
    if (this.localIds.has(id)) return this.store().tail(id, bytes)
    return this.ask<TermTail | null>({ op: 'tail', id, bytes }).catch(() => null)
  }

  async resize(id: string, cols: number, rows: number): Promise<void> {
    if (this.localIds.has(id)) return this.store().resize(id, cols, rows)
    await this.ask({ op: 'resize', id, cols, rows })
  }

  async close(id: string): Promise<void> {
    if (this.localIds.delete(id)) return this.store().close(id)
    await this.ask({ op: 'close', id })
  }
}
