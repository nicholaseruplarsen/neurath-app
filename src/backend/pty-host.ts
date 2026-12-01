import { mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { PTY_PROTOCOL, ptyHostSocket, type PtyReply, type PtyRequest } from './pty-protocol'
import { TermStore } from './terminals'

const IDLE_EXIT_MS = 10 * 60_000

export function servePtyHost(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const sock = ptyHostSocket(dir)
  const pidFile = join(dir, `pty-${PTY_PROTOCOL}.pid`)
  const store = new TermStore(false)
  let idleSince = Date.now()

  const handle = async (r: PtyRequest): Promise<unknown> => {
    switch (r.op) {
      case 'ping':
        return { pid: process.pid, protocol: PTY_PROTOCOL, terminals: store.size }
      case 'open':
        return store.open(r.command, r.args, { env: r.env, cwd: r.cwd, resizable: r.resizable, keepMs: Number(r.keepMs) || undefined })
      case 'read':
        return store.read(String(r.id), Number(r.from) || 0, Number(r.wait) || 0)
      case 'write':
        return store.write(String(r.id), String(r.data))
      case 'tail':
        return store.tail(String(r.id), Number(r.bytes) || 0)
      case 'resize':
        return store.resize(String(r.id), Number(r.cols), Number(r.rows))
      case 'close':
        return store.close(String(r.id))
    }
    throw new Error(`unknown op ${(r as { op: string }).op}`)
  }

  const server = createServer((s: Socket) => {
    let buf = ''
    s.setEncoding('utf8')
    s.on('error', () => undefined)
    s.on('data', (d: string) => {
      buf += d
      let nl
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl)
        buf = buf.slice(nl + 1)
        let r: PtyRequest
        try {
          r = JSON.parse(line) as PtyRequest
        } catch {
          continue
        }
        handle(r).then(
          (value) => ({ n: r.n, ok: true, value }) as PtyReply,
          (e) => ({ n: r.n, ok: false, error: (e as Error)?.message ?? String(e) }) as PtyReply
        ).then((reply) => {
          if (!s.destroyed) s.write(`${JSON.stringify(reply)}\n`)
        })
      }
    })
  })

  const listen = () =>
    server.listen(sock, () => {
      writeFileSync(pidFile, String(process.pid))
      console.log(`${new Date().toISOString()} pty host ${process.pid} listening (protocol ${PTY_PROTOCOL})`)
    })
  server.on('error', (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EADDRINUSE') throw e
    const probe = connect(sock)
    probe.on('connect', () => {
      probe.destroy()
      process.exit(0)
    })
    probe.on('error', () => {
      try {
        unlinkSync(sock)
      } catch {}
      listen()
    })
  })
  listen()

  process.on('SIGHUP', () => undefined)
  process.on('SIGINT', () => undefined)
  process.on('SIGPIPE', () => undefined)
  setInterval(() => {
    if (store.size) idleSince = Date.now()
    if (Date.now() - idleSince < IDLE_EXIT_MS) return
    server.close()
    try {
      unlinkSync(sock)
    } catch {}
    rmSync(pidFile, { force: true })
    process.exit(0)
  }, 30_000).unref()
}
