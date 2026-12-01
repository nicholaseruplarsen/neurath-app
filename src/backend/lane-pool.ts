import { existsSync, type FSWatcher, mkdirSync, readdirSync, readFileSync, rmSync, statSync, watch, writeFileSync } from 'node:fs'
import { join } from 'node:path'

let generation = 0
let waiters: (() => void)[] = []
const watched = new Map<string, FSWatcher>()

export const wakeGeneration = (): number => generation

export function wake(): void {
  generation++
  const now = waiters
  waiters = []
  for (const w of now) w()
}

export function watchFolders(dirs: string[]): void {
  for (const dir of dirs) {
    if (watched.has(dir)) continue
    try {
      mkdirSync(dir, { recursive: true })
      const w = watch(dir, { persistent: false }, () => wake())
      w.on('error', () => {
        w.close()
        watched.delete(dir)
        wake()
      })
      watched.set(dir, w)
    } catch {
    }
  }
}

export function nextWake(since: number, ms: number): Promise<void> {
  if (generation !== since) return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      waiters = waiters.filter((w) => w !== done)
      resolve()
    }
    const timer = setTimeout(done, Math.max(0, ms))
    waiters.push(done)
  })
}

const envInt = (name: string, fallback: number) => {
  const n = process.env[name] ? Number(process.env[name]) : NaN
  return Number.isInteger(n) && n >= 0 ? n : fallback
}

export const WARM_CAP = envInt('HARNESS_WARM_CAP', 2)
export const ACTIVE_CAP = envInt('HARNESS_ACTIVE_CAP', 10)
export const ACTIVE_AGE_MS = envInt('HARNESS_ACTIVE_AGE_MS', 60_000)
export const BUSY_MS = 2 * 60_000

export const warmDir = (dir: string): string => join(dir, 'warm-spares')
export const activeDir = (dir: string): string => join(dir, 'active-turns')

interface Held {
  chat: string
  pid: number
  at: number
}

function running(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function heldIn(folder: string): Held[] {
  let names: string[] = []
  try {
    names = readdirSync(folder)
  } catch {
    return []
  }
  const out: Held[] = []
  for (const chat of names) {
    if (chat.includes('.')) continue
    try {
      const o = JSON.parse(readFileSync(join(folder, chat), 'utf8')) as { pid: number; at: number }
      if (running(o.pid)) out.push({ chat, pid: o.pid, at: o.at })
      else rmSync(join(folder, chat), { force: true })
    } catch {
    }
  }
  return out
}

function hold(folder: string, chat: string, at: number): void {
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, chat), JSON.stringify({ pid: process.pid, at }))
}

const evictors = new Map<string, () => void>()
const evictMark = (dir: string, chat: string) => join(warmDir(dir), `${chat}.evict`)

function locked<T>(folder: string, fn: () => T): T {
  mkdirSync(folder, { recursive: true })
  const lock = join(folder, '.lock')
  for (let i = 0; i < 200; i++) {
    try {
      mkdirSync(lock)
      try {
        return fn()
      } finally {
        rmSync(lock, { recursive: true, force: true })
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      try {
        if (Date.now() - statSync(lock).mtimeMs > 5000) rmSync(lock, { recursive: true, force: true })
      } catch {
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)
    }
  }
  return fn()
}

export function claimWarm(dir: string, chat: string, at: number, evict: () => void): boolean {
  if (WARM_CAP <= 0) return false
  return locked(warmDir(dir), () => claimLocked(dir, chat, at, evict))
}

function claimLocked(dir: string, chat: string, at: number, evict: () => void): boolean {
  rmSync(evictMark(dir, chat), { force: true })
  const others = heldIn(warmDir(dir)).filter((h) => h.chat !== chat && !existsSync(evictMark(dir, h.chat)))
  if (others.length >= WARM_CAP) {
    const oldest = others.reduce((a, b) => (b.at < a.at ? b : a))
    if (oldest.at >= at) return false
    const local = oldest.pid === process.pid ? evictors.get(oldest.chat) : undefined
    if (local) {
      rmSync(join(warmDir(dir), oldest.chat), { force: true })
      evictors.delete(oldest.chat)
      local()
    } else writeFileSync(evictMark(dir, oldest.chat), '')
  }
  evictors.set(chat, evict)
  hold(warmDir(dir), chat, at)
  return true
}

export const warmEvicted = (dir: string, chat: string): boolean => existsSync(evictMark(dir, chat))

export function releaseWarm(dir: string, chat: string): void {
  if (!evictors.delete(chat)) return
  rmSync(join(warmDir(dir), chat), { force: true })
  rmSync(evictMark(dir, chat), { force: true })
  wake()
}

const turns = new Set<string>()

export function turnBegan(dir: string, chat: string): void {
  turns.add(chat)
  hold(activeDir(dir), chat, Date.now())
}

export function turnEnded(dir: string, chat: string): void {
  if (!turns.delete(chat)) return
  rmSync(join(activeDir(dir), chat), { force: true })
  wake()
}

export function busyTurns(dir: string, lastOutput: (chat: string) => number, except?: string, now = Date.now()): string[] {
  return heldIn(activeDir(dir))
    .filter((h) => h.chat !== except && now - Math.max(h.at, lastOutput(h.chat)) < BUSY_MS)
    .map((h) => h.chat)
}

export function admitted(dir: string, lastOutput: (chat: string) => number, chat: string, typed: boolean, queuedAt: number, now = Date.now()): boolean {
  return ACTIVE_CAP <= 0 || typed || now - queuedAt >= ACTIVE_AGE_MS || busyTurns(dir, lastOutput, chat, now).length < ACTIVE_CAP
}
