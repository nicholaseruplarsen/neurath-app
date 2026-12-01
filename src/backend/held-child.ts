import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { basename, join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import { heldDir, holderSocket, type HolderReply, type HolderRequest } from './holder'

type Request = HolderRequest extends infer R ? (R extends { n: number } ? Omit<R, 'n'> : never) : never

class Holder {
  private sock: Socket | null = null
  private n = 0
  private waiting = new Map<number, (r: HolderReply) => void>()
  private buf = ''

  constructor(private agentDir: string, private bundle: string) {}

  private async open(): Promise<Socket> {
    if (this.sock && !this.sock.destroyed) return this.sock
    const path = holderSocket(this.agentDir)
    let s = await this.dial(path)
    if (!s) {
      this.start()
      for (let i = 0; i < 60 && !s; i++) {
        await new Promise((r) => setTimeout(r, 50))
        s = await this.dial(path)
      }
    }
    if (!s) throw new Error('the holder didn’t start')
    s.on('data', (d) => {
      this.buf += d
      let nl
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const r = JSON.parse(this.buf.slice(0, nl)) as HolderReply
        this.buf = this.buf.slice(nl + 1)
        this.waiting.get(r.n)?.(r)
        this.waiting.delete(r.n)
      }
    })
    s.on('close', () => {
      this.sock = null
      for (const [n, w] of this.waiting) w({ n, ok: false, error: 'the holder closed its connection' })
      this.waiting.clear()
    })
    s.unref()
    this.sock = s
    return s
  }

  private dial(path: string): Promise<Socket | null> {
    return new Promise((resolve) => {
      const s = connect(path)
      s.once('connect', () => resolve(s))
      s.once('error', () => resolve(null))
    })
  }

  private start(): void {
    const log = join(this.agentDir, 'runner.log')
    mkdirSync(heldDir(this.agentDir), { recursive: true, mode: 0o700 })
    const out = openSync(log, 'a')
    const child = spawn(process.env.HARNESS_ELECTRON_BIN || process.execPath, [this.bundle, '--holder', this.agentDir], {
      detached: true,
      stdio: ['ignore', out, out],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    })
    closeSync(out)
    child.unref()
  }

  async ask(req: Request): Promise<HolderReply> {
    const s = await this.open()
    const n = ++this.n
    const reply = new Promise<HolderReply>((resolve) => this.waiting.set(n, resolve))
    s.ref()
    s.write(`${JSON.stringify({ ...req, n })}\n`)
    try {
      return await reply
    } finally {
      if (!this.waiting.size) s.unref()
    }
  }
}

const holders = new Map<string, Holder>()
const holderFor = (agentDir: string, bundle: string) => {
  let h = holders.get(agentDir)
  if (!h) holders.set(agentDir, (h = new Holder(agentDir, bundle)))
  return h
}

function exitOf(dir: string): { code: number | null; signal: NodeJS.Signals | null; error?: string } | null {
  try {
    return JSON.parse(readFileSync(join(dir, 'exit'), 'utf8'))
  } catch {
    return null
  }
}

const pidOf = (dir: string): number => {
  try {
    return Number(readFileSync(join(dir, 'pid'), 'utf8')) || 0
  } catch {
    return 0
  }
}

const POLL_MS = 100

export interface HeldOptions {
  agentDir: string
  bundle: string
  onPid?: (pid: number) => void
}

export class HeldChild extends EventEmitter {
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly stdin: Writable
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  pid: number | undefined
  readonly dir: string
  replaying = false
  private holder: Holder
  private chain: Promise<unknown> = Promise.resolve()
  private outAt = 0
  private errAt = 0
  private replayTo = 0
  private timer: NodeJS.Timeout | null = null
  private detached = false

  private constructor(readonly id: string, private o: HeldOptions) {
    super()
    this.dir = join(heldDir(o.agentDir), id)
    this.holder = holderFor(o.agentDir, o.bundle)
    this.stdin = new Writable({
      write: (chunk, _enc, cb) => {
        this.send({ op: 'write', id: this.id, data: String(chunk) })
        cb()
      },
      final: (cb) => {
        this.send({ op: 'end', id: this.id })
        cb()
      }
    })
    this.stdin.on('error', () => undefined)
  }

  static start(command: string, args: string[], opts: { cwd: string; env?: NodeJS.ProcessEnv }, o: HeldOptions): HeldChild {
    const c = new HeldChild(randomUUID(), o)
    const env = Object.fromEntries(Object.entries(opts.env ?? process.env).filter((e): e is [string, string] => typeof e[1] === 'string'))
    mkdirSync(c.dir, { recursive: true })
    const asked = Date.now()
    c.send({ op: 'spawn', id: c.id, command, args, cwd: opts.cwd, env }, (r) => {
      const took = Date.now() - asked
      if (took > 5000) console.log(`${new Date().toISOString()} the holder took ${Math.round(took / 1000)} s to start ${basename(command)} (${r.ok ? `pid ${r.pid}` : r.error})`)
      if (!r.ok) return c.fail(r.error)
      c.gotPid(r.pid)
    })
    c.follow()
    return c
  }

  static async attach(id: string, o: HeldOptions): Promise<{ child: HeldChild; open: boolean } | null> {
    const c = new HeldChild(id, o)
    if (!existsSync(join(c.dir, 'out'))) return null
    const info = await c.holder.ask({ op: 'info', id }).catch(() => null)
    const ended = exitOf(c.dir)
    if (!ended && !(info?.ok && info.running)) {
      const pid = pidOf(c.dir)
      if (pid && alive(pid)) return null
    }
    c.gotPid(info?.ok && info.pid ? info.pid : pidOf(c.dir) || undefined)
    try {
      c.replayTo = statSync(join(c.dir, 'out')).size
    } catch {
      c.replayTo = 0
    }
    c.replaying = c.replayTo > 0
    c.follow()
    return { child: c, open: !!(info?.ok && info.open) }
  }

  private gotPid(pid: number | undefined) {
    if (!pid || this.pid) return
    this.pid = pid
    this.o.onPid?.(pid)
    this.emit('pid', pid)
  }

  private send(req: Request, then?: (r: HolderReply) => void) {
    this.chain = this.chain.then(() =>
      this.holder.ask(req).then(
        (r) => then?.(r),
        (e: Error) => then?.({ n: 0, ok: false, error: e.message })
      )
    )
  }

  private fail(error: string) {
    if (this.exitCode !== null) return
    this.stop()
    this.emit('error', new Error(error))
    this.exitCode = 1
    this.stdout.end()
    this.stderr.end()
    setImmediate(() => this.emit('close', 1, null))
  }

  private follow() {
    this.timer = setInterval(() => this.tick(), POLL_MS)
    setImmediate(() => this.tick())
  }

  private stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private tick() {
    if (this.detached || this.exitCode !== null) return
    const ended = exitOf(this.dir)
    this.outAt = this.drain('out', this.outAt, this.stdout)
    this.errAt = this.drain('err', this.errAt, this.stderr)
    if (this.replaying && this.outAt >= this.replayTo) {
      this.replaying = false
      this.emit('caught-up')
    }
    if (ended) {
      this.outAt = this.drain('out', this.outAt, this.stdout)
      this.errAt = this.drain('err', this.errAt, this.stderr)
      return this.finish(ended)
    }
    if (this.pid && !alive(this.pid) && !exitOf(this.dir)) this.finish({ code: null, signal: 'SIGKILL', error: 'its holder stopped' })
  }

  private drain(name: 'out' | 'err', at: number, to: PassThrough): number {
    let fd: number
    try {
      fd = openSync(join(this.dir, name), 'r')
    } catch {
      return at
    }
    try {
      const size = fstatSync(fd).size
      const buf = Buffer.alloc(1 << 16)
      while (at < size) {
        const n = readSync(fd, buf, 0, Math.min(buf.length, size - at), at)
        if (n <= 0) break
        at += n
        to.write(Buffer.from(buf.subarray(0, n)))
      }
    } finally {
      closeSync(fd)
    }
    return at
  }

  private finish(e: { code: number | null; signal: NodeJS.Signals | null; error?: string }) {
    if (this.exitCode !== null || this.signalCode !== null) return
    this.stop()
    if (e.error && !e.signal) return this.fail(e.error)
    this.exitCode = e.code
    this.signalCode = e.signal
    this.stdout.end()
    this.stderr.end()
    setImmediate(() => this.emit('close', e.code, e.signal))
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    if (!this.pid) {
      this.once('pid', () => this.kill(signal))
      return false
    }
    try {
      process.kill(this.pid, signal)
      return true
    } catch {
      return false
    }
  }

  detach(): void {
    this.detached = true
    this.stop()
  }

  dispose(): void {
    this.detach()
    rmSync(this.dir, { recursive: true, force: true })
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}
