import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const controlDir = () => process.env.HARNESS_SSH_DIR || join(homedir(), '.neurath', 'ssh')
const SSH = () => process.env.HARNESS_SSH || 'ssh'

const SESSIONS_BELOW_SSHD_MAX_SESSIONS = 7
const PROBE_HANG_MS = 12_000
const SLOW_MS = 3000
const COMPRESSED_LANES = new Set(['bulk'])
const FRESH_MS = 20_000
const DOWN_MS = 4000
const KEEP_MS = 10 * 60_000

const common = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3']
const controlPath = (lane: string, host = '%n') => join(controlDir(), `${host}.${lane}`)

export function sshOptions(lane = 'cmd'): string[] {
  mkdirSync(controlDir(), { recursive: true, mode: 0o700 })
  return ['-o', 'ControlMaster=no', '-o', `ControlPath=${controlPath(lane)}`, ...common]
}

interface Master {
  host: string
  lane: string
  ok: boolean
  checked: number
  err: string
  used: number
  flight: Promise<void> | null
  active: number
  waiters: (() => void)[]
}

const masters = new Map<string, Master>()
const log: { at: string; host: string; lane: string; event: string; ms?: number }[] = []

function master(host: string, lane: string): Master {
  const key = `${host}\0${lane}`
  let m = masters.get(key)
  if (!m) masters.set(key, (m = { host, lane, ok: false, checked: 0, err: '', used: 0, flight: null, active: 0, waiters: [] }))
  return m
}

function note(m: Master, event: string, ms?: number) {
  log.push({ at: new Date().toISOString(), host: m.host, lane: m.lane, event, ms })
  if (log.length > 50) log.shift()
  console.log(`${new Date().toISOString()} ssh ${m.host} [${m.lane}]: ${event}${ms !== undefined ? ` (${ms} ms)` : ''}`)
}

function run(args: string[], timeout: number, waitFor: 'close' | 'exit' = 'close'): Promise<{ code: number | null; stderr: string; ms: number }> {
  const t0 = Date.now()
  return new Promise((resolve) => {
    const opts: SpawnOptions = { stdio: ['ignore', 'ignore', 'pipe'] }
    const c = spawn(SSH(), args, opts)
    let stderr = ''
    c.stderr?.on('data', (d: Buffer) => (stderr += d.toString()))
    const timer = setTimeout(() => c.kill('SIGKILL'), timeout)
    const done = (code: number | null) => {
      clearTimeout(timer)
      resolve({ code, stderr: stderr.trim(), ms: Date.now() - t0 })
    }
    c.on('error', (e) => done((stderr = e.message, null)))
    c.on(waitFor, (code: number | null) => done(code))
  })
}

function killQuietly(pid: number) {
  try {
    process.kill(pid, 'SIGTERM')
  } catch {
    return
  }
}

async function heal(m: Master): Promise<void> {
  const opts = sshOptions(m.lane)
  const check = await run([...opts, '-O', 'check', m.host], 3000)
  if (check.code === 0) {
    const probe = await run([...opts, '-T', m.host, 'true'], PROBE_HANG_MS)
    if (probe.code === 0) {
      if (probe.ms >= SLOW_MS) note(m, 'master answers slowly; keeping it', probe.ms)
      m.ok = true
      m.checked = Date.now()
      return
    }
    note(m, probe.code === null ? 'master is stale, reopening it' : `master failed (${probe.stderr.split('\n').pop()}), reopening it`, probe.ms)
    const pid = Number(/pid=(\d+)/.exec(check.stderr)?.[1])
    await run([...opts, '-O', 'stop', m.host], 3000)
    if (pid) setTimeout(() => killQuietly(pid), 120_000).unref()
  } else if (m.ok) note(m, `master is gone (${check.stderr.split('\n').pop() || 'no answer'}), reopening it`, check.ms)
  rmSync(controlPath(m.lane, m.host), { force: true })
  const open = await run(['-o', 'ControlMaster=yes', '-o', `ControlPath=${controlPath(m.lane)}`,'-o', 'ControlPersist=600', ...(COMPRESSED_LANES.has(m.lane) ? ['-o', 'Compression=yes'] : []), ...common, '-N', '-f', m.host], 20_000, 'exit')
  const again = await run([...opts, '-O', 'check', m.host], 3000)
  m.checked = Date.now()
  m.ok = again.code === 0
  m.err = m.ok ? '' : `ssh ${m.host}: ${open.stderr.split('\n').pop() || again.stderr.split('\n').pop() || 'couldn’t open a connection'}`
  note(m, m.ok ? 'opened master' : `couldn’t open master: ${m.err}`, open.ms)
}

export async function ensureMaster(host: string, lane = 'cmd'): Promise<void> {
  const m = master(host, lane)
  m.used = Date.now()
  return ready(m)
}

async function ready(m: Master): Promise<void> {
  if (!m.flight) {
    if (m.ok && Date.now() - m.checked < FRESH_MS) return
    if (!m.ok && m.err && Date.now() - m.checked < DOWN_MS) throw new Error(m.err)
    m.flight = heal(m).finally(() => (m.flight = null))
  }
  await m.flight
  if (!m.ok) throw new Error(m.err)
}

export function suspectMaster(host: string, lane = 'cmd') {
  const m = master(host, lane)
  m.checked = 0
}

async function slot(m: Master): Promise<() => void> {
  if (m.active >= SESSIONS_BELOW_SSHD_MAX_SESSIONS) await new Promise<void>((r) => m.waiters.push(r))
  else m.active++
  let released = false
  return () => {
    if (released) return
    released = true
    const next = m.waiters.shift()
    if (next) next()
    else m.active--
  }
}

export async function sshSession(host: string, lane = 'cmd'): Promise<() => void> {
  await ensureMaster(host, lane)
  return slot(master(host, lane))
}

export async function streamLane(host: string): Promise<string> {
  for (let i = 0; ; i++) {
    const lane = `s${i}`
    const m = master(host, lane)
    if (m.active + m.waiters.length < SESSIONS_BELOW_SSHD_MAX_SESSIONS || i >= 7) return lane
  }
}

export async function sshStream(host: string, lane: string, args: string[], opts: SpawnOptions = {}): Promise<ChildProcess> {
  const release = await sshSession(host, lane)
  const c = spawn(SSH(), [...sshOptions(lane), ...args], opts)
  c.on('close', release)
  c.on('error', release)
  return c
}

export async function hostAlive(host: string): Promise<{ ok: boolean; error?: string }> {
  try {
    await ensureMaster(host)
    return { ok: true }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

export function sshStatus() {
  return {
    masters: [...masters.values()].map((m) => ({ host: m.host, lane: m.lane, ok: m.ok, checked: m.checked ? new Date(m.checked).toISOString() : null, error: m.err || undefined, active: m.active, waiting: m.waiters.length })),
    log: log.slice(-20)
  }
}

setInterval(() => {
  for (const m of masters.values()) if (Date.now() - m.used < KEEP_MS && !m.flight) void ready(m).catch(() => undefined)
}, 30_000).unref()
