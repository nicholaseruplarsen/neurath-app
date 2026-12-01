import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { onHost } from './hosts'
import { ensureMaster, sshOptions, suspectMaster } from './ssh-master'
import { swr } from './swr'

export const READ_LANE = 'read'
const KEEP_DAYS = 7
const dir = () => process.env.HARNESS_CROSS_HOST_CACHE || join(homedir(), '.neurath', 'cache', 'cross-host')
const fileOf = (key: string) => join(dir(), `${createHash('sha1').update(key).digest('hex').slice(0, 24)}.json`)

let swept = false
function sweepOld(): void {
  if (swept) return
  swept = true
  const cut = Date.now() - KEEP_DAYS * 86_400_000
  try {
    for (const name of readdirSync(dir())) {
      const p = join(dir(), name)
      if (statSync(p).mtimeMs < cut) rmSync(p, { force: true })
    }
  } catch {
  }
}

export function crossHostRead<T>(key: string, ttlMs: number, load: () => Promise<T>, opts: { fresh?: boolean } = {}): Promise<T> {
  sweepOld()
  return swr.get(key, ttlMs, load, { fresh: opts.fresh, persist: fileOf(key) })
}

export const crossHostPeek = <T>(key: string): T | undefined => swr.peek<T>(key, fileOf(key))

export const forgetCrossHost = (prefix: string): void => swr.invalidate(prefix)

export const FORWARD_LANE = 'fwd'

export async function forwardPorts(host: string, ports: string[], cancel = false): Promise<void> {
  if (!cancel) await ensureMaster(host, FORWARD_LANE)
  const forwards = ports.flatMap((p) => {
    const [local, remote = local] = p.split(':')
    return ['-L', `127.0.0.1:${local}:127.0.0.1:${remote}`]
  })
  await new Promise<void>((resolve, reject) =>
    execFile(process.env.HARNESS_SSH || 'ssh', [...sshOptions(FORWARD_LANE), '-O', cancel ? 'cancel' : 'forward', ...forwards, host], { timeout: 15_000 }, (err, _o, stderr) => {
      if (!err || cancel) return resolve()
      const said = String(stderr).trim().split('\n').pop() || err.message
      if (/forwarding failed|already in use|cannot listen/i.test(said)) suspectMaster(host, FORWARD_LANE)
      reject(new Error(`ssh ${host}: ${said}`))
    })
  )
}

export const suspectForwards = (host: string): void => suspectMaster(host, FORWARD_LANE)

export function onOtherHost(host: string, command: string, opts: { timeout?: number; input?: Buffer | string } = {}): Promise<Buffer> {
  const input = typeof opts.input === 'string' ? Buffer.from(opts.input) : opts.input
  return onHost(host, command, { timeout: opts.timeout, input, lane: READ_LANE })
}
