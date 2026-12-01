import { execFileSync, spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ManagedChat } from './chats'
import { mcpHttpEndpoint } from './mcp-http'

export const SUPERVISOR_FLAG = '--agent-supervisor'

const file = (dir: string) => join(dir, 'supervisor.json')
const lockDir = (dir: string) => join(dir, 'supervisor.lock')

export function sharedRunnerOn(dir: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.HARNESS_SHARED_RUNNER === '1') return true
  if (env.HARNESS_SHARED_RUNNER === '0') return false
  return existsSync(join(dir, 'shared-runner'))
}

export function sharedEligible(chat: ManagedChat | undefined): boolean {
  return !!chat && chat.provider !== 'codex' && !chat.box && !chat.host && !chat.home
}

interface Record {
  pid: number
  startedAt: string
  leaving?: boolean
}

function read(dir: string): Record | null {
  try {
    return JSON.parse(readFileSync(file(dir), 'utf8')) as Record
  } catch {
    return null
  }
}

export function isSupervisor(pid: number): boolean {
  try {
    process.kill(pid, 0)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EPERM') return false
  }
  if (process.platform === 'linux')
    try {
      return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(SUPERVISOR_FLAG)
    } catch {
      return false
    }
  const kept = supervisorChecks.get(pid)
  if (kept && Date.now() - kept.at < SUPERVISOR_KEPT_MS) return kept.is
  let is = false
  try {
    is = execFileSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8', timeout: 5000 }).includes(SUPERVISOR_FLAG)
  } catch {
    is = false
  }
  supervisorChecks.set(pid, { at: Date.now(), is })
  return is
}
const SUPERVISOR_KEPT_MS = 10_000
const supervisorChecks = new Map<number, { at: number; is: boolean }>()

export function supervisorPid(dir: string): number | null {
  const r = read(dir)
  return r && !r.leaving && isSupervisor(r.pid) ? r.pid : null
}

function withLock<T>(dir: string, fn: () => T): T {
  mkdirSync(dir, { recursive: true })
  for (let i = 0; ; i++) {
    try {
      mkdirSync(lockDir(dir))
      break
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      try {
        if (Date.now() - statSync(lockDir(dir)).mtimeMs > 5000) rmdirSync(lockDir(dir))
      } catch {
      }
      if (i > 500) throw new Error('The shared runner’s lock is stuck; try again')
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)
    }
  }
  try {
    return fn()
  } finally {
    try {
      rmdirSync(lockDir(dir))
    } catch {
    }
  }
}

export function ensureSupervisor(dir: string, bundle: string, env: NodeJS.ProcessEnv): void {
  if (supervisorPid(dir)) return
  withLock(dir, () => {
    if (supervisorPid(dir)) return
    const out = openSync(join(dir, 'runner.log'), 'a')
    const child = spawn(env.HARNESS_ELECTRON_BIN || process.execPath, [bundle, SUPERVISOR_FLAG], { detached: true, stdio: ['ignore', out, out], env: { ...env, ELECTRON_RUN_AS_NODE: '1' } })
    closeSync(out)
    if (child.pid) writeFileSync(file(dir), JSON.stringify({ pid: child.pid, startedAt: new Date().toISOString() } satisfies Record))
    child.unref()
  })
}

let leaving = false
let onLeave: (() => void)[] = []
let inSupervisor = false

export const supervising = () => inSupervisor
export const supervisorLeaving = () => leaving
export function onLeaving(fn: () => void): () => void {
  if (leaving) {
    fn()
    return () => undefined
  }
  onLeave.push(fn)
  return () => {
    onLeave = onLeave.filter((f) => f !== fn)
  }
}

function leave(dir: string, why: string) {
  if (leaving) return
  leaving = true
  console.log(`${new Date().toISOString()} shared runner ${process.pid} leaving: ${why}`)
  try {
    withLock(dir, () => {
      if (read(dir)?.pid === process.pid) writeFileSync(file(dir), JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), leaving: true } satisfies Record))
    })
  } catch {
  }
  for (const r of onLeave.splice(0)) r()
}

const SCAN_MS = 250
const RECONCILE_MS = 5000
const RETRY_MS = 2000
const CODE_CHECK_MS = 2000
const IDLE_EXIT_MS = 5 * 60_000
const LANE_SCAN_MS = 5000

export async function runSupervisor(): Promise<void> {
  const [{ agentConfig, runAgentQueue, sharedCandidates }, { ChatRegistry }] = await Promise.all([import('./agent'), import('./chats')])
  const config = agentConfig()
  const dir = config.dir
  inSupervisor = true
  const mine = withLock(dir, () => {
    const r = read(dir)
    if (r && r.pid !== process.pid && !r.leaving && isSupervisor(r.pid)) return false
    writeFileSync(file(dir), JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() } satisfies Record))
    return true
  })
  if (!mine) return
  console.log(`${new Date().toISOString()} shared runner ${process.pid} started`)
  await releaseOrphans(dir)
  process.on('SIGTERM', () => leave(dir, 'stopped'))
  process.on('SIGINT', () => leave(dir, 'interrupted'))
  process.on('SIGHUP', () => undefined)
  const bundle = process.argv[1]
  const codeAt = (() => {
    try {
      const st = statSync(bundle)
      return `${st.size}:${st.mtimeMs}`
    } catch {
      return null
    }
  })()
  let codeChecked = Date.now()
  const running = new Map<string, Promise<void>>()
  const tried = new Map<string, number>()
  let idleSince = Date.now()
  let lanesScanned = 0
  const { nextWake, wake, wakeGeneration, watchFolders } = await import('./lane-pool')
  watchFolders([join(dir, 'queue'), join(dir, 'working')])
  onLeaving(wake)
  for (;;) {
    const seen = wakeGeneration()
    if (!leaving && Date.now() - codeChecked > CODE_CHECK_MS) {
      codeChecked = Date.now()
      try {
        const st = statSync(bundle)
        if (codeAt && `${st.size}:${st.mtimeMs}` !== codeAt && Date.now() - st.mtimeMs > 5000) {
          leave(dir, 'rebuilt code')
          ensureSupervisor(dir, bundle, process.env)
        }
      } catch {
      }
    }
    if (leaving) {
      if (!running.size) break
      await Promise.race([...running.values(), new Promise((r) => setTimeout(r, SCAN_MS))])
      continue
    }
    const registry = new ChatRegistry(dir)
    const lanes = Date.now() - lanesScanned >= LANE_SCAN_MS
    if (lanes) {
      lanesScanned = Date.now()
      mcpHttpEndpoint(config, bundle)
    }
    let retryIn = RECONCILE_MS
    for (const chat of sharedCandidates(config, lanes)) {
      if (running.has(chat)) continue
      const since = Date.now() - (tried.get(chat) ?? 0)
      if (since < RETRY_MS) {
        retryIn = Math.min(retryIn, RETRY_MS - since)
        continue
      }
      if (!sharedEligible(registry.get(chat)) && !existsSync(join(dir, 'lanes', chat, 'turn.json'))) continue
      tried.set(chat, Date.now())
      running.set(
        chat,
        runAgentQueue(chat, config)
          .catch((e) => console.error(`${new Date().toISOString()} shared runner: ${chat}:`, e))
          .finally(() => {
            running.delete(chat)
            wake()
          })
      )
    }
    if (running.size) idleSince = Date.now()
    else if (Date.now() - idleSince > IDLE_EXIT_MS) break
    await nextWake(seen, Math.max(50, Math.min(retryIn, LANE_SCAN_MS - (Date.now() - lanesScanned), CODE_CHECK_MS * 2)))
  }
  withLock(dir, () => {
    if (read(dir)?.pid === process.pid) writeFileSync(file(dir), JSON.stringify({ pid: 0, startedAt: new Date().toISOString() } satisfies Record))
  })
  if (leaving && sharedRunnerOn(dir) && sharedCandidates(config).length) ensureSupervisor(dir, bundle, process.env)
  console.log(`${new Date().toISOString()} shared runner ${process.pid} left`)
}

async function releaseOrphans(dir: string): Promise<void> {
  const [{ HeldChild }, { heldDir }, { runnerBundle }] = await Promise.all([import('./held-child'), import('./holder'), import('./runner-entry')])
  const named = new Set<string>()
  for (const chat of laneChats(dir)) {
    try {
      named.add((JSON.parse(readFileSync(join(dir, 'lanes', chat, 'turn.json'), 'utf8')) as { held: string }).held)
    } catch {
    }
  }
  let ids: string[] = []
  try {
    ids = readdirSync(heldDir(dir)).filter((n) => /^[\w-]{36}$/.test(n) && !named.has(n))
  } catch {
    return
  }
  for (const id of ids) {
    const found = await HeldChild.attach(id, { agentDir: dir, bundle: runnerBundle() }).catch(() => null)
    if (!found) {
      rmSync(join(heldDir(dir), id), { recursive: true, force: true })
      continue
    }
    const { child } = found
    child.detach()
    if (child.pid && !existsSync(join(heldDir(dir), id, 'exit'))) {
      child.stdin.end()
      const until = Date.now() + 3000
      while (Date.now() < until && !existsSync(join(heldDir(dir), id, 'exit'))) await new Promise((r) => setTimeout(r, 100))
      if (!existsSync(join(heldDir(dir), id, 'exit'))) child.kill('SIGTERM')
    }
    rmSync(join(heldDir(dir), id), { recursive: true, force: true })
    console.log(`${new Date().toISOString()} shared runner: let go of ${id}, left in the holder by a supervisor that stopped`)
  }
}

export function laneChats(dir: string): string[] {
  try {
    return readdirSync(join(dir, 'lanes'))
  } catch {
    return []
  }
}
