import { execFile, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { PassThrough, Writable } from 'node:stream'
import { idleSleepMs } from './app-settings'
import { onHost, remotePath } from './hosts'
import { ensureMaster, sshOptions, sshStream, streamLane } from './ssh-master'

const DAEMON = String.raw`
const fs = require('fs'), net = require('net'), path = require('path'), { spawn } = require('child_process')
const [, , mode, dir, from] = process.argv
const p = (f) => path.join(dir, f)
const EOF = '\u0000EOF'
if (mode === 'start') {
  fs.writeFileSync(p('daemon.pid'), String(process.pid))
  const out = fs.openSync(p('out'), 'a'), err = fs.openSync(p('err'), 'a')
  const env = { ...process.env }
  if (fs.existsSync(p('api-key'))) {
    env.ANTHROPIC_API_KEY = fs.readFileSync(p('api-key'), 'utf8')
    fs.unlinkSync(p('api-key'))
    for (const k of ['ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'ANTHROPIC_BASE_URL']) delete env[k]
    if (fs.existsSync(p('workspace-id'))) {
      const workspaceId = fs.readFileSync(p('workspace-id'), 'utf8')
      fs.unlinkSync(p('workspace-id'))
      const headers = (env.ANTHROPIC_CUSTOM_HEADERS || '').split('\n').filter((line) => !/^\s*anthropic-workspace-id\s*:/i.test(line) && line.trim())
      env.ANTHROPIC_CUSTOM_HEADERS = [...headers, 'anthropic-workspace-id: ' + workspaceId].join('\n')
    }
  }
  const child = spawn('bash', [p('cmd.sh')], { env, stdio: ['pipe', out, err] })
  child.stdin.on('error', () => {})
  let open = true
  const server = net.createServer((s) => {
    let buf = ''
    s.on('error', () => {})
    s.on('data', (d) => {
      buf += d
      let nl
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl)
        buf = buf.slice(nl + 1)
        if (!open) continue
        if (line === EOF) { open = false; child.stdin.end() } else child.stdin.write(line + '\n')
      }
    })
  })
  try { fs.unlinkSync(p('in.sock')) } catch {}
  server.listen(p('in.sock'))
  let idleMs = 600000
  try { idleMs = Number(fs.readFileSync(p('idle-ms'), 'utf8')) || idleMs } catch {}
  const finished = () => {
    const size = fs.statSync(p('out')).size, len = Math.min(size, 256 * 1024), b = Buffer.alloc(len), fd = fs.openSync(p('out'), 'r')
    try { fs.readSync(fd, b, 0, len, size - len) } finally { fs.closeSync(fd) }
    let done = false, bg = 0
    for (const l of b.toString('utf8').split('\n')) {
      let o
      try { o = JSON.parse(l) } catch { continue }
      if (o.type === 'result') done = true
      else if (o.type === 'system') { if (o.subtype === 'background_tasks_changed' && Array.isArray(o.tasks)) bg = o.tasks.length }
      else if (o.type !== 'command_lifecycle' || o.state === 'queued' || o.state === 'started') done = false
    }
    return done && bg === 0
  }
  let seen = -1, quietSince = Date.now()
  setInterval(() => {
    if (!open) return
    let size = 0
    try { size = fs.statSync(p('out')).size } catch {}
    if (size !== seen) { seen = size; quietSince = Date.now(); return }
    if (Date.now() - quietSince < idleMs) return
    try { if (!finished()) return } catch { return }
    open = false
    child.stdin.end()
    try { fs.appendFileSync(p('err'), 'neurath-turn: input ended after ' + Math.round(idleMs / 60000) + ' min idle past the end of the turn\n') } catch {}
  }, 30000).unref()
  const end = (sig) => () => child.kill(sig)
  process.on('SIGTERM', end('SIGTERM'))
  process.on('SIGHUP', () => {})
  child.on('exit', (code, signal) => {
    fs.writeFileSync(p('exit'), String(code === null ? 128 + (signal === 'SIGKILL' ? 9 : 15) : code))
    server.close()
    try { fs.unlinkSync(p('in.sock')) } catch {}
    process.exit(0)
  })
} else if (mode === 'attach') {
  let at = Number(from) || 0
  let sock = null
  const pending = []
  const connect = () => {
    if (!fs.existsSync(p('in.sock'))) return
    sock = net.connect(p('in.sock'))
    sock.on('connect', () => { for (const l of pending.splice(0)) sock.write(l) })
    sock.on('error', () => { sock = null })
  }
  connect()
  process.stdin.on('data', (d) => (sock && !sock.connecting ? sock.write(d) : pending.push(d)))
  process.stdin.on('error', () => {})
  const fd = fs.openSync(p('out'), 'r')
  const buf = Buffer.alloc(1 << 16)
  const drain = () => {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, at)
      if (n <= 0) return
      at += n
      if (!process.stdout.write(buf.subarray(0, n))) return 'wait'
    }
  }
  const tick = () => {
    const done = fs.existsSync(p('exit'))
    if (drain() === 'wait') return process.stdout.once('drain', tick)
    if (done) {
      const code = Number(fs.readFileSync(p('exit'), 'utf8')) || 0
      return process.stdout.write('', () => process.exit(code))
    }
    setTimeout(tick, 150)
  }
  tick()
}
`

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

const SSH_FAILED = 255
const BACKOFF_MS = [2000, 5000, 10_000, 30_000]
const GIVE_UP_MS = 24 * 60 * 60_000

export interface RemoteTurnOptions {
  apiKey?: string
  apiWorkspaceId?: string
  host: string
  cwd: string
  args: string[]
  mcp?: { sock: string; spec: string }
  onPid?: (pid: number) => void
  stopped?: () => boolean
  log?: (line: string) => void
}

export class RemoteTurn extends EventEmitter {
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly stdin: Writable
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  private attach: ChildProcess | null = null
  private dir = ''
  private received = 0
  private queued: string[] = []
  private killed = false
  private lostSince = 0
  private attempt = 0
  private lane = ''

  constructor(private o: RemoteTurnOptions) {
    super()
    this.stdin = new Writable({
      write: (chunk, _enc, cb) => {
        this.send(String(chunk))
        cb()
      },
      final: (cb) => {
        this.send('\u0000EOF\n')
        cb()
      }
    })
    void this.start().catch((e: Error) => this.emit('error', e))
  }

  get pid(): number | undefined {
    return this.attach?.pid
  }

  private send(text: string) {
    const a = this.attach
    if (a?.stdin && !a.stdin.destroyed && a.exitCode === null) a.stdin.write(text)
    else this.queued.push(text)
  }

  private async start() {
    const { host } = this.o
    const cwd = remotePath(host, this.o.cwd)
    const args = this.o.args.map((a, i) => (this.o.args[i - 1] === '--add-dir' ? remotePath(host, a) : a))
    const id = randomUUID()
    this.dir = `.neurath/turns/${id}`
    const cmd = `cd ${quote(cwd)} || exit 1\nPATH="$HOME/.local/bin:$PATH"\nexport MCP_TIMEOUT=90000\nexec claude ${args.map(quote).join(' ')}\n`
    const payload = Buffer.from(JSON.stringify({ daemon: DAEMON, cmd, apiKey: this.o.apiKey, workspaceId: this.o.apiWorkspaceId, idleMs: Math.max(idleSleepMs(), 600_000) }))
    await this.forwardMcp()
    await onHost(
      host,
      `set -e; mkdir -p -m 700 ~/.neurath/bin ~/${this.dir}; cd ~/${this.dir}; node -e 'const fs=require("fs");const j=JSON.parse(fs.readFileSync(0,"utf8"));fs.writeFileSync(process.env.HOME+"/.neurath/bin/neurath-turn.js",j.daemon);fs.writeFileSync("cmd.sh",j.cmd);if(j.apiKey)fs.writeFileSync("api-key",j.apiKey,{mode:384});if(j.workspaceId)fs.writeFileSync("workspace-id",j.workspaceId,{mode:384});if(j.idleMs)fs.writeFileSync("idle-ms",String(j.idleMs))'; : > out; setsid nohup node ~/.neurath/bin/neurath-turn.js start "$PWD" </dev/null >/dev/null 2>&1 & for i in $(seq 1 50); do [ -S in.sock ] && exit 0; [ -e exit ] && exit 0; sleep 0.1; done; echo 'the turn daemon did not start' >&2; exit 1`,
      { input: payload, timeout: 60_000 }
    )
    void this.connect()
  }

  private async forwardMcp(): Promise<void> {
    const m = this.o.mcp
    if (!m) return
    try {
      await onHost(this.o.host, `rm -f ${quote(m.sock)}`, { timeout: 30_000 })
      const lane = await this.streamLane()
      await ensureMaster(this.o.host, lane)
      await new Promise<void>((resolve, reject) =>
        execFile('ssh', [...sshOptions(lane), '-O', 'forward', '-R', m.spec, this.o.host], { timeout: 20_000 }, (err, _o, stderr) => (err ? reject(new Error(String(stderr).trim() || err.message)) : resolve()))
      )
      await onHost(this.o.host, `for i in $(seq 1 100); do [ -S ${quote(m.sock)} ] && exit 0; sleep 0.1; done; exit 1`, { timeout: 30_000 })
    } catch (e) {
      this.o.log?.(`${new Date().toISOString()} the MCP socket on ${this.o.host} isn’t forwarded yet: ${(e as Error).message}`)
    }
  }

  private async streamLane(): Promise<string> {
    this.lane ||= await streamLane(this.o.host)
    return this.lane
  }

  private async connect() {
    let a: ChildProcessWithoutNullStreams
    try {
      a = (await sshStream(this.o.host, await this.streamLane(), ['-T', this.o.host, `exec node ~/.neurath/bin/neurath-turn.js attach ~/${this.dir} ${this.received}`], { stdio: ['pipe', 'pipe', 'pipe'] })) as ChildProcessWithoutNullStreams
    } catch (e) {
      this.o.log?.(`${new Date().toISOString()} couldn’t attach to the turn on ${this.o.host}: ${(e as Error).message}`)
      return void this.attachEnded(SSH_FAILED)
    }
    this.attach = a
    a.stdin.on('error', () => undefined)
    if (a.pid) this.o.onPid?.(a.pid)
    for (const t of this.queued.splice(0)) a.stdin.write(t)
    a.stdout.on('data', (d: Buffer) => {
      this.received += d.length
      this.lostSince = 0
      this.attempt = 0
      this.stdout.write(d)
    })
    a.stderr.on('data', (d: Buffer) => this.stderr.write(d))
    a.on('error', () => undefined)
    a.on('close', (code) => void this.attachEnded(code))
  }

  private async attachEnded(code: number | null) {
    this.attach = null
    if (code !== null && code !== SSH_FAILED) return this.finish(code)
    const exit = await this.remoteExit()
    if (exit !== null) return this.finish(exit)
    if (this.killed || this.o.stopped?.()) {
      await this.killRemote()
      return this.finish(143)
    }
    this.lostSince ||= Date.now()
    if (Date.now() - this.lostSince > GIVE_UP_MS) {
      this.stderr.write(`Lost ${this.o.host} for a day; the turn may still be running there\n`)
      return this.finish(SSH_FAILED)
    }
    const wait = BACKOFF_MS[Math.min(this.attempt++, BACKOFF_MS.length - 1)]
    this.o.log?.(`${new Date().toISOString()} lost the turn's connection to ${this.o.host}; attaching again in ${wait / 1000}s at byte ${this.received}`)
    setTimeout(() => void this.forwardMcp().then(() => this.connect()), wait)
  }

  private async remoteExit(): Promise<number | null> {
    try {
      const out = String(await onHost(this.o.host, `cat ~/${this.dir}/exit 2>/dev/null || true`, { timeout: 15_000 })).trim()
      if (out !== '') {
        const rest = await onHost(this.o.host, `tail -c +${this.received + 1} ~/${this.dir}/out`, { timeout: 60_000 })
        if (rest.length) {
          this.received += rest.length
          this.stdout.write(rest)
        }
        return Number(out) || 0
      }
    } catch {
    }
    return null
  }

  private async killRemote() {
    await onHost(this.o.host, `kill -TERM "$(cat ~/${this.dir}/daemon.pid 2>/dev/null)" 2>/dev/null || true`, { timeout: 15_000 }).catch(() => undefined)
  }

  private finish(code: number) {
    if (this.exitCode !== null) return
    this.exitCode = code
    this.stdout.end()
    this.stderr.end()
    void onHost(this.o.host, `rm -rf ~/${this.dir}`, { timeout: 15_000 }).catch(() => undefined)
    setImmediate(() => this.emit('close', code, null))
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    this.killed = true
    void this.killRemote()
    this.attach?.kill(signal)
    return true
  }
}
