import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const FIRST_FROM_DISK = new Set(['graph.active', 'tickets.list', 'coordinator.tasks', 'agent.context', 'agent.claudeOptions', 'jarvis.view', 'projects.list', 'team.view', 'diagram.view', ...LONG_LIVED()])
const MAX_AGE_MS = 10 * 60_000
function LONG_LIVED(): string[] {
  return ['kb.list', 'kb.readView', 'projects.status', 'skypilot.view']
}
const LONG_AGE_MS = 24 * 3600_000
const WRITE_EVERY_MS = 15_000
const AWAY_WRITE_EVERY_MS = 60_000
const REFRESH_SAME_MS = MAX_AGE_MS / 2
const MAX_BYTES = 512 * 1024
const WARM_BURST_QUIET_MS = 50

export class FirstAnswers {
  private asked = new Set<string>()
  private warming = new Map<string, Promise<unknown>>()
  private warmBurstOver = false
  private lastWarmAt = 0
  private written = new Map<string, Written>()

  constructor(private readonly dir = join(homedir(), '.neurath', 'cache', 'first-answers')) {}

  private file(key: string): string {
    return join(this.dir, `${createHash('sha1').update(key).digest('hex').slice(0, 20)}.json`)
  }

  run(method: string, args: unknown[], run: () => Promise<unknown>, fromDisk = true): Promise<unknown> {
    if (fromDisk && !FIRST_FROM_DISK.has(method) && !this.warming.size) return run()
    let key: string
    try {
      key = JSON.stringify([method, args])
    } catch {
      return run()
    }
    const disk = FIRST_FROM_DISK.has(method)
    const started = this.warming.get(key)
    if (started) {
      if (!fromDisk && !this.warmBurstOver) return started
      const kept = disk ? this.read(key) : null
      return kept ? Promise.resolve(kept.value) : started
    }
    if (!fromDisk && !this.warmBurstOver) return this.warm(key, disk, run)
    if (!disk) return run()
    const live = run().then((value) => {
      this.keep(key, value)
      return value
    })
    if (this.asked.has(key)) return live
    this.asked.add(key)
    if (!fromDisk) return live
    const kept = this.read(key)
    if (!kept) return live
    live.catch(() => undefined)
    return Promise.resolve(kept.value)
  }

  private warm(key: string, disk: boolean, run: () => Promise<unknown>): Promise<unknown> {
    if (disk) this.asked.add(key)
    this.lastWarmAt = Date.now()
    const live = new Promise((r) => setImmediate(r))
      .then(run)
      .then((value) => {
        if (disk) this.keep(key, value)
        return value
      })
    live.catch(() => undefined)
    this.warming.set(key, live)
    const settle = () => {
      if (this.warming.get(key) === live) this.warming.delete(key)
    }
    live.then(settle, settle)
    this.endBurstWhenQuiet()
    const kept = disk ? this.read(key) : null
    return kept ? Promise.resolve(kept.value) : Promise.reject(new Error('still warming'))
  }

  private endBurstWhenQuiet(): void {
    const at = Date.now()
    setTimeout(() => {
      if (this.lastWarmAt <= at) this.warmBurstOver = true
    }, WARM_BURST_QUIET_MS)
  }

  copy(key: string): { value: unknown; at: number } | null {
    try {
      const k = JSON.parse(readFileSync(this.file(`away:${key}`), 'utf8')) as { key: string; at: number; value: unknown }
      return k.key === `away:${key}` && Date.now() - k.at < LONG_AGE_MS ? { value: k.value, at: k.at } : null
    } catch {
      return null
    }
  }

  keepCopy(key: string, value: unknown): void {
    this.keep(`away:${key}`, value)
  }

  private read(key: string): { value: unknown } | null {
    try {
      const k = JSON.parse(readFileSync(this.file(key), 'utf8')) as { key: string; at: number; value: unknown }
      const method = (JSON.parse(key) as [string])[0]
      return k.key === key && Date.now() - k.at < (LONG_LIVED().includes(method) ? LONG_AGE_MS : MAX_AGE_MS) ? { value: k.value } : null
    } catch {
      return null
    }
  }

  private keep(key: string, value: unknown): void {
    const now = Date.now()
    const last = this.written.get(key)
    const gap = key.startsWith('away:') ? AWAY_WRITE_EVERY_MS : WRITE_EVERY_MS
    if (!mayWrite(last, now, gap, value)) return
    try {
      const text = JSON.stringify({ key, at: now, value })
      if (text === undefined || text.length > MAX_BYTES) return
      const body = text.slice(text.indexOf(',"value":'))
      if (!changedOrOld(last, now, body)) {
        this.written.set(key, { ...last!, tried: now, value })
        return
      }
      this.written.set(key, { at: now, tried: now, value, body })
      mkdirSync(this.dir, { recursive: true })
      const file = this.file(key)
      const tmp = `${file}.${process.pid}.tmp`
      writeFileSync(tmp, text)
      renameSync(tmp, file)
    } catch {
    }
  }
}

type Written = { at: number; tried: number; value: unknown; body: string }

export function mayWrite(last: Written | undefined, now: number, gap: number, value: unknown): boolean {
  if (!last) return true
  if (now - last.tried < gap) return false
  return last.value !== value || now - last.at >= REFRESH_SAME_MS
}

export function changedOrOld(last: Written | undefined, now: number, body: string): boolean {
  return !last || last.body !== body || now - last.at >= REFRESH_SAME_MS
}
