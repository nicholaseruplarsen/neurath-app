import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, mkdirSync, openSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { join } from 'node:path'

export const PROTOCOL = 1

export const heldDir = (agentDir: string) => join(agentDir, 'holder')
export const holderSocket = (agentDir: string) => join(heldDir(agentDir), `holder-${PROTOCOL}.sock`)

export type HolderRequest =
  | { n: number; op: 'spawn'; id: string; command: string; args: string[]; cwd: string; env: Record<string, string> }
  | { n: number; op: 'write'; id: string; data: string }
  | { n: number; op: 'end'; id: string }
  | { n: number; op: 'info'; id: string }
  | { n: number; op: 'ping' }

export type HolderReply = { n: number; ok: true; pid?: number; open?: boolean; running?: boolean; holder?: number } | { n: number; ok: false; error: string }

const IDLE_EXIT_MS = 10 * 60_000

export function serveHolder(agentDir: string): void {
  const root = heldDir(agentDir)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const sock = holderSocket(agentDir)
  const held = new Map<string, { child: ChildProcess; open: boolean }>()
  let idleSince = Date.now()

  const handle = (r: HolderRequest): HolderReply => {
    if (r.op === 'ping') return { n: r.n, ok: true, holder: process.pid }
    if (!/^[\w-]{1,80}$/.test(r.id)) return { n: r.n, ok: false, error: 'bad id' }
    const h = held.get(r.id)
    if (r.op === 'info') return { n: r.n, ok: true, running: !!h, open: !!h?.open, pid: h?.child.pid }
    if (r.op === 'spawn') {
      if (h) return { n: r.n, ok: true, pid: h.child.pid }
      const dir = join(root, r.id)
      mkdirSync(dir, { recursive: true })
      const out = openSync(join(dir, 'out'), 'a')
      const err = openSync(join(dir, 'err'), 'a')
      let child: ChildProcess
      try {
        child = spawn(r.command, r.args, { cwd: r.cwd, env: r.env, stdio: ['pipe', out, err] })
      } finally {
        closeSync(out)
        closeSync(err)
      }
      const entry = { child, open: true }
      held.set(r.id, entry)
      child.stdin!.on('error', () => (entry.open = false))
      let ended = false
      const end = (code: number | null, signal: NodeJS.Signals | null, error?: string) => {
        if (ended) return
        ended = true
        held.delete(r.id)
        if (!held.size) idleSince = Date.now()
        try {
          writeFileSync(join(dir, 'exit'), JSON.stringify({ code, signal, ...(error ? { error } : {}) }))
        } catch {
        }
      }
      child.on('error', (e) => end(null, null, e.message))
      child.on('exit', (code, signal) => end(code, signal))
      if (child.pid) writeFileSync(join(dir, 'pid'), String(child.pid))
      return { n: r.n, ok: true, pid: child.pid }
    }
    if (!h) return { n: r.n, ok: false, error: 'not running' }
    if (r.op === 'write') {
      if (!h.open) return { n: r.n, ok: false, error: 'input ended' }
      h.child.stdin!.write(r.data)
      return { n: r.n, ok: true }
    }
    if (h.open) {
      h.open = false
      h.child.stdin!.end()
    }
    return { n: r.n, ok: true }
  }

  const server = createServer((s: Socket) => {
    let buf = ''
    s.on('error', () => undefined)
    s.on('data', (d) => {
      buf += d
      let nl
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl)
        buf = buf.slice(nl + 1)
        let reply: HolderReply
        try {
          const r = JSON.parse(line) as HolderRequest
          try {
            reply = handle(r)
          } catch (e) {
            reply = { n: r.n, ok: false, error: (e as Error).message }
          }
        } catch {
          continue
        }
        s.write(`${JSON.stringify(reply)}\n`)
      }
    })
  })

  const listen = () =>
    server.listen(sock, () => {
      writeFileSync(join(root, `holder-${PROTOCOL}.pid`), String(process.pid))
      console.log(`${new Date().toISOString()} holder ${process.pid} listening (protocol ${PROTOCOL})`)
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
      } catch {
      }
      listen()
    })
  })
  listen()

  process.on('SIGHUP', () => undefined)
  process.on('SIGINT', () => undefined)
  setInterval(() => {
    if (held.size || Date.now() - idleSince < IDLE_EXIT_MS) return
    server.close()
    try {
      unlinkSync(sock)
    } catch {
    }
    rmSync(join(root, `holder-${PROTOCOL}.pid`), { force: true })
    process.exit(0)
  }, 30_000).unref()
}
