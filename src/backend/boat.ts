import { execFile } from 'node:child_process'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import type { BoatBox, BoatSync } from '../shared/boat'

export function boatBin(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.BOAT_BIN) return env.BOAT_BIN
  const home = homedir()
  return [join(home, '.ascii/bin/boat'), join(home, '.local/bin/boat'), '/opt/homebrew/bin/boat', '/usr/local/bin/boat'].find((p) => existsSync(p)) ?? null
}

export function boatHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.HARNESS_BOAT_DIR || join(homedir(), '.neurath', 'boat')
}

export function mirroredBoxes(): string[] {
  try {
    return readdirSync(boatHome()).filter((d) => d.startsWith('bx_'))
  } catch {
    return []
  }
}

export function boxOfLog(path: string): string | null {
  const rel = relative(boatHome(), path)
  if (rel.startsWith('..') || rel.startsWith(sep)) return null
  const box = rel.split(sep)[0]
  return box?.startsWith('bx_') ? box : null
}

export function boxLog(id: string): { box: string; path: string } | null {
  for (const box of mirroredBoxes()) {
    const projects = join(boatHome(), box, 'projects')
    try {
      for (const d of readdirSync(projects)) {
        const path = join(projects, d, `${id}.jsonl`)
        if (existsSync(path)) return { box, path }
      }
    } catch {
    }
  }
  return null
}

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export function boxTurn(box: string, cwd: string, args: string[]): [string, string[]] {
  const bin = boatBin()
  if (!bin) throw new Error('No boat CLI on this Mac to reach the box')
  return [bin, ['ssh', box, '--no-update', '--', `cd ${quote(cwd)} && exec claude ${args.map(quote).join(' ')}`]]
}

function boat(args: string[], timeout = 30_000): Promise<any[]> {
  const bin = boatBin()
  if (!bin) return Promise.reject(new Error('No boat CLI on this Mac'))
  return new Promise((resolve, reject) =>
    execFile(bin, [...args, '--json', '--no-update'], { timeout, maxBuffer: 32 * 1024 * 1024 }, (err, stdout) => {
      const lines = stdout
        .split('\n')
        .filter((l) => l.startsWith('{'))
        .map((l) => {
          try {
            return JSON.parse(l)
          } catch {
            return null
          }
        })
        .filter(Boolean)
      const failed = lines.find((l) => l.event === 'error')
      if (err || failed) reject(new Error(`boat ${args[0]}: ${failed?.error ?? err?.message}`))
      else resolve(lines)
    })
  )
}

function onBox(box: string, command: string, timeout = 60_000): Promise<Buffer> {
  const bin = boatBin()
  if (!bin) return Promise.reject(new Error('No boat CLI on this Mac'))
  return new Promise((resolve, reject) =>
    execFile(bin, ['ssh', box, '--no-update', '--', command], { timeout, maxBuffer: 256 * 1024 * 1024, encoding: 'buffer' }, (err, stdout, stderr) =>
      err ? reject(new Error(`boat ssh ${box}: ${String(stderr).trim().split('\n').pop() || err.message}`)) : resolve(stdout)
    )
  )
}

const stoppedState = (s: any) => !!s?.stoppedAt || s?.state === 'stopped' || s?.state === 'stopping'

export async function ensureBox(box: string): Promise<void> {
  const since = Date.now()
  for (;;) {
    const [info] = await boat(['info', box])
    const s = info?.sandbox
    if (!s) throw new Error(`boat has no box ${box}`)
    if (!stoppedState(s)) return
    if (s.state !== 'stopping') {
      await boat(['resume', box, '--ttl', '7200'], 180_000)
      return
    }
    if (Date.now() - since > 120_000) throw new Error(`The box ${box} is still stopping`)
    await new Promise((r) => setTimeout(r, 5000))
  }
}

export async function liveBoxes(): Promise<BoatBox[]> {
  const [list] = await boat(['list'])
  return ((list?.sandboxes as any[]) ?? [])
    .filter((b) => b && !stoppedState(b) && b.state !== 'deleted')
    .map((b) => ({ id: String(b.id), name: String(b.name ?? b.id), state: String(b.state ?? ''), vcpu: Number(b.vcpu ?? 0), memoryGB: Number(b.memoryGB ?? 0) }))
}

const MIRROR_MINUTES = 24 * 60
const LOCK_STALE_MS = 120_000

export async function pullLogs(box: string): Promise<number> {
  const root = join(boatHome(), box)
  mkdirSync(root, { recursive: true })
  const lock = join(root, '.sync.lock')
  try {
    closeSync(openSync(lock, 'wx'))
  } catch {
    try {
      if (Date.now() - statSync(lock).mtimeMs < LOCK_STALE_MS) return 0
      rmSync(lock, { force: true })
      closeSync(openSync(lock, 'wx'))
    } catch {
      return 0
    }
  }
  try {
    const listing = String(await onBox(box, `cd ~/.claude/projects 2>/dev/null && find . -maxdepth 2 -path './-home*' -name '*.jsonl' -mmin -${MIRROR_MINUTES} -printf '%s %P\\n'`))
    let pulled = 0
    for (const line of listing.split('\n')) {
      const m = /^(\d+) (-home[^/]*\/[0-9a-f-]{36}\.jsonl)$/.exec(line.trim())
      if (!m) continue
      const size = Number(m[1])
      const local = join(root, 'projects', m[2])
      const have = existsSync(local) ? statSync(local).size : 0
      if (have === size) continue
      mkdirSync(dirname(local), { recursive: true })
      const from = have < size ? have : 0
      const data = await onBox(box, `tail -c +${from + 1} ~/.claude/projects/${quote(m[2])}`)
      if (from === 0) writeFileSync(local, data)
      else appendFileSync(local, data)
      pulled++
    }
    return pulled
  } finally {
    rmSync(lock, { force: true })
  }
}

const FRESH_MS = 8_000

export class Boat {
  private last: { at: number; value: BoatSync } | null = null
  private pending: Promise<BoatSync> | null = null

  sync(): Promise<BoatSync> {
    if (this.last && Date.now() - this.last.at < FRESH_MS) return Promise.resolve(this.last.value)
    this.pending ??= this.read()
      .catch((e: Error): BoatSync => ({ ok: false, reason: e.message }))
      .then((value) => {
        this.last = { at: Date.now(), value }
        this.pending = null
        return value
      })
    return this.last ? Promise.resolve(this.last.value) : this.pending
  }

  private async read(): Promise<BoatSync> {
    if (!boatBin()) return { ok: false, reason: 'No boat CLI on this Mac' }
    const boxes = await liveBoxes()
    await Promise.all(boxes.map((b) => pullLogs(b.id).catch(() => 0)))
    return { ok: true, boxes }
  }
}
