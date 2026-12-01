import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const GRACE_MS = 8000
const KILL_WAIT_MS = 2000
const POLL_MS = 100
const LOCK_STALE_MS = 5000

export interface Proc {
  pid: number
  ppid: number
  started: string
  command: string
}

function processes(): Proc[] {
  const out = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,lstart=,command='], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } })
  return out
    .split('\n')
    .map((line) => line.match(/^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), started: m[3].replace(/\s+/g, ' '), command: m[4].trim() }))
}

const sameProcess = (a: Proc, b: Proc) => a.pid === b.pid && a.ppid === b.ppid && a.started === b.started && a.command === b.command

function stillThere(p: Proc): boolean {
  try {
    return processes().some((q) => sameProcess(q, p))
  } catch {
    return false
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function peers(self = process.pid): { me: Proc; peers: Proc[] } | null {
  const all = processes()
  const me = all.find((p) => p.pid === self)
  if (!me) return null
  return { me, peers: all.filter((p) => p.pid !== self && p.ppid === me.ppid && p.command === me.command) }
}

interface Tickets {
  next: number
  held: Record<string, number>
}

const procKey = (p: Proc) => `${p.pid}@${p.started}`

function locked<T>(dir: string, fn: () => T): T {
  const lock = join(dir, 'dev-instances.lock')
  const deadline = Date.now() + LOCK_STALE_MS * 2
  for (;;) {
    try {
      mkdirSync(lock)
      break
    } catch {
      try {
        if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) rmdirSync(lock)
      } catch {
      }
      if (Date.now() > deadline) throw new Error('could not take the dev instance lock')
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
    }
  }
  try {
    return fn()
  } finally {
    rmdirSync(lock)
  }
}

function readTickets(file: string): Tickets {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Tickets
  } catch {
    return { next: 1, held: {} }
  }
}

export function takeTicket(dir: string, me: Proc, live: Proc[]): number {
  return locked(dir, () => {
    const file = join(dir, 'dev-instances.json')
    const t = readTickets(file)
    const keep = new Set(live.map(procKey))
    const held = Object.fromEntries(Object.entries(t.held).filter(([k]) => keep.has(k)))
    const ticket = t.next
    held[procKey(me)] = ticket
    writeFileSync(`${file}.tmp`, JSON.stringify({ next: ticket + 1, held } satisfies Tickets))
    renameSync(`${file}.tmp`, file)
    return ticket
  })
}

function ticketOf(dir: string, p: Proc): number | undefined {
  return readTickets(join(dir, 'dev-instances.json')).held[procKey(p)]
}

export function claimTicket(dir: string, self = process.pid): number | null {
  try {
    const found = peers(self)
    if (!found) return null
    mkdirSync(dir, { recursive: true })
    return takeTicket(dir, found.me, [found.me, ...found.peers])
  } catch {
    return null
  }
}

export function newerThan(dir: string, a: Proc, b: Proc, aTicket?: number): boolean {
  const ta = Date.parse(a.started)
  const tb = Date.parse(b.started)
  if (ta !== tb && !Number.isNaN(ta) && !Number.isNaN(tb)) return ta > tb
  return (aTicket ?? ticketOf(dir, a) ?? 0) > (ticketOf(dir, b) ?? 0)
}

export type Handoff =
  | { role: 'newest'; replaced: { pid: number; ended: 'quit' | 'killed' | 'stuck' }[] }
  | { role: 'superseded'; by: number }

export async function replaceOlderInstances(dir: string, ticket: number | null, self = process.pid, grace = GRACE_MS): Promise<Handoff> {
  let found: ReturnType<typeof peers>
  try {
    found = peers(self)
  } catch {
    return { role: 'newest', replaced: [] }
  }
  if (!found) return { role: 'newest', replaced: [] }
  const me = found.me
  const mine = ticket ?? undefined
  const newer = () => (peers(self)?.peers ?? []).find((p) => newerThan(dir, p, me) && !newerThan(dir, me, p, mine))
  const n = newer()
  if (n) return { role: 'superseded', by: n.pid }
  const older = found.peers.filter((p) => newerThan(dir, me, p, mine))

  const signal = (p: Proc, sig: NodeJS.Signals) => {
    if (!stillThere(p)) return
    try {
      process.kill(p.pid, sig)
    } catch {
    }
  }
  for (const p of older) signal(p, 'SIGTERM')
  const replaced: { pid: number; ended: 'quit' | 'killed' | 'stuck' }[] = []
  const deadline = Date.now() + grace
  for (const p of older) {
    while (stillThere(p) && Date.now() < deadline) {
      const n = newer()
      if (n) return { role: 'superseded', by: n.pid }
      await sleep(POLL_MS)
    }
    if (!stillThere(p)) {
      replaced.push({ pid: p.pid, ended: 'quit' })
      continue
    }
    signal(p, 'SIGKILL')
    const killDeadline = Date.now() + KILL_WAIT_MS
    while (stillThere(p) && Date.now() < killDeadline) await sleep(POLL_MS)
    replaced.push({ pid: p.pid, ended: stillThere(p) ? 'stuck' : 'killed' })
  }
  return { role: 'newest', replaced }
}
