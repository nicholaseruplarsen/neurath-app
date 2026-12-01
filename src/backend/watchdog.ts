import { execFile } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { WatchdogProblem } from '../shared/watchdog'
import { ACTIVE_AGE_MS } from './lane-pool'

const TICK_MS = 15_000
const BUSY_SHARE = 0.5
const WINDOW_MS = 2 * 60_000
const STUCK_AFTER_CAP_WAIT_MS = 2 * 60_000
const STUCK_MS = Math.max(0, ACTIVE_AGE_MS) + STUCK_AFTER_CAP_WAIT_MS
const RESTART_AGAIN_MS = 10 * 60_000
const REPORT_AGAIN_MS = 60 * 60_000

interface Sample {
  at: number
  cpu: number
}

const run = (cmd: string, args: string[]): Promise<string> =>
  new Promise((done) => execFile(cmd, args, { timeout: 10_000 }, (_err, out) => done(String(out ?? ''))))

function seconds(time: string): number {
  return time
    .trim()
    .split(':')
    .reduce((s, part) => s * 60 + Number(part), 0)
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const readPid = (file: string): number | null => {
  try {
    const n = Number(readFileSync(file, 'utf8'))
    return n > 1 && alive(n) ? n : null
  } catch {
    return null
  }
}

const names = (dir: string): string[] => {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

export class Watchdog {
  private samples = new Map<number, Sample[]>()
  private stuckSince = new Map<string, number>()
  private restartedAt = new Map<string, number>()
  private problems: WatchdogProblem[] = []
  private reported: Record<string, number>
  private readonly reportedFile: string
  private readonly lockFile: string

  constructor(
    private readonly dir: string,
    private readonly report: (p: WatchdogProblem) => void,
    private readonly titleOf: (chat: string) => string | null,
    private readonly restart: (chat: string) => boolean = () => false
  ) {
    this.reportedFile = join(dir, 'watchdog', 'reported.json')
    this.lockFile = join(dir, 'watchdog', 'watcher.pid')
    try {
      this.reported = JSON.parse(readFileSync(this.reportedFile, 'utf8'))
    } catch {
      this.reported = {}
    }
  }

  start(): void {
    setInterval(() => void this.tick().catch(() => undefined), TICK_MS).unref()
  }

  view(): WatchdogProblem[] {
    return this.problems
  }

  private watcher(): boolean {
    const holder = readPid(this.lockFile)
    if (holder && holder !== process.pid) return false
    if (holder !== process.pid) {
      mkdirSync(join(this.dir, 'watchdog'), { recursive: true })
      writeFileSync(this.lockFile, String(process.pid))
    }
    return true
  }

  private async tick(): Promise<void> {
    if (!this.watcher()) return
    const now = Date.now()
    const lanes = join(this.dir, 'lanes')
    const runners = new Map<number, string[]>()
    for (const chat of names(lanes)) {
      const pid = readPid(join(lanes, chat, 'runner.pid'))
      if (pid) runners.set(pid, [...(runners.get(pid) ?? []), chat])
    }
    const found: WatchdogProblem[] = []
    if (runners.size) {
      const out = await run('ps', ['-o', 'pid=,time=', '-p', [...runners.keys()].join(',')])
      for (const line of out.split('\n')) {
        const m = /^\s*(\d+)\s+(\S+)/.exec(line)
        if (!m) continue
        const pid = Number(m[1])
        const list = this.samples.get(pid) ?? []
        list.push({ at: now, cpu: seconds(m[2]) })
        while (list.length > 2 && now - list[1].at >= WINDOW_MS) list.shift()
        this.samples.set(pid, list)
        const first = list[0]
        const span = now - first.at
        if (span < WINDOW_MS - TICK_MS) continue
        const share = (list[list.length - 1].cpu - first.cpu) / (span / 1000)
        const chats = runners.get(pid)!
        if (share >= BUSY_SHARE * chats.length) {
          const chat = chats[0]
          found.push({
            kind: 'runner-busy',
            chat,
            title: this.titleOf(chat),
            pid,
            since: this.since(`runner-busy:${pid}`, first.at),
            text: `${chats.length > 1 ? `The shared runner of ${chats.length} chats` : 'Its runner'} (pid ${pid}) has used ${Math.round(share * 100)}% of a core for the last ${Math.round(span / 60_000)} minutes. A runner only passes messages on, so it is stuck in a loop.`
          })
        }
      }
    }
    for (const pid of this.samples.keys()) if (!runners.has(pid)) this.samples.delete(pid)
    const inLine = new Set<string>()
    for (const folder of ['queue', 'working']) {
      for (const name of names(join(this.dir, folder))) {
        if (!name.endsWith('.json')) continue
        try {
          const chat = JSON.parse(readFileSync(join(this.dir, folder, name), 'utf8'))?.sessionId
          if (typeof chat === 'string' && !existsSync(join(lanes, chat, 'live.json'))) inLine.add(chat)
        } catch {
        }
      }
    }
    const owners = await busyElsewhere(runners)
    for (const chat of [...this.stuckSince.keys()]) if (!inLine.has(chat) || owners.has(chat)) this.stuckSince.delete(chat)
    for (const chat of inLine) {
      if (owners.has(chat)) continue
      if (!this.stuckSince.has(chat)) this.stuckSince.set(chat, now)
      const age = now - this.stuckSince.get(chat)!
      if (age < STUCK_MS) continue
      const pid = readPid(join(lanes, chat, 'runner.pid'))
      if (pid && now - (this.restartedAt.get(chat) ?? 0) > RESTART_AGAIN_MS) {
        this.restartedAt.set(chat, now)
        this.stuckSince.delete(chat)
        let restarted = false
        try {
          restarted = this.restart(chat)
        } catch (e) {
          console.error('watchdog restart:', e)
        }
        if (restarted) {
          console.log(`${new Date().toISOString()} watchdog: ${chat}'s messages waited ${Math.round(age / 60_000)} min with no turn running; restarted its runner (pid ${pid})`)
          continue
        }
      }
      found.push({
        kind: 'stuck-message',
        chat,
        title: this.titleOf(chat),
        pid,
        since: new Date(now - age).toISOString(),
        text: `Messages have waited ${Math.round(age / 60_000)} minutes in line with no turn running ${pid ? `while its runner (pid ${pid}) does nothing with them${this.restartedAt.has(chat) ? ', even after an automatic restart' : ''}` : 'and no runner to send them'}.`
      })
    }
    this.problems = found
    for (const p of found) {
      const key = `${p.kind}:${p.chat}:${p.pid ?? ''}`
      if (now - (this.reported[key] ?? 0) < REPORT_AGAIN_MS) continue
      this.reported[key] = now
      try {
        this.report(p)
      } catch (e) {
        console.error('watchdog report:', e)
      }
    }
    for (const [k, at] of Object.entries(this.reported)) if (now - at > 24 * REPORT_AGAIN_MS) delete this.reported[k]
    try {
      mkdirSync(join(this.dir, 'watchdog'), { recursive: true })
      writeFileSync(this.reportedFile, JSON.stringify(this.reported))
    } catch {
    }
  }

  private firstSeen = new Map<string, string>()
  private since(key: string, fallback: number): string {
    const at = this.firstSeen.get(key) ?? new Date(fallback).toISOString()
    this.firstSeen.set(key, at)
    return at
  }
}

async function busyElsewhere(runners: Map<number, string[]>): Promise<Set<string>> {
  const dir = join(process.env.HARNESS_CLAUDE_DIR || process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'sessions')
  const sessions = new Map<number, string>()
  for (const name of names(dir)) {
    if (!/^\d+\.json$/.test(name)) continue
    try {
      const o = JSON.parse(readFileSync(join(dir, name), 'utf8'))
      if (typeof o?.sessionId !== 'string' || o.status === 'idle' || typeof o.pid !== 'number' || !alive(o.pid)) continue
      sessions.set(o.pid, o.sessionId)
    } catch {
    }
  }
  const out = new Set<string>()
  if (!sessions.size) return out
  const parents = await run('ps', ['-o', 'pid=,ppid=', '-p', [...sessions.keys()].join(',')])
  for (const line of parents.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)/.exec(line)
    if (m && !runners.has(Number(m[2]))) out.add(sessions.get(Number(m[1]))!)
  }
  return out
}
