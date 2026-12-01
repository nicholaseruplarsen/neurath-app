import { mkdirSync, readFileSync, renameSync, statSync, writeFile } from 'node:fs'
import { dirname } from 'node:path'

type Entry = {
  persist?: string
  value?: unknown
  has: boolean
  at: number
  checked: number
  changedAt: number
  asked: number
  ttl: number
  load: () => Promise<unknown>
  pending?: Promise<unknown>
  pendingFrom: number
  error: string | null
}

const WARM_FOR_MS = 3 * 60_000
const WARM_TICK_MS = 15_000
const FORGET_MS = 30 * 60_000

class Swr {
  private entries = new Map<string, Entry>()
  private timer: ReturnType<typeof setInterval> | null = null

  get<T>(key: string, ttl: number, load: () => Promise<T>, opts: { fresh?: boolean; persist?: string } = {}): Promise<T> {
    const now = Date.now()
    let e = this.entries.get(key)
    if (!e) {
      e = { has: false, at: 0, checked: 0, changedAt: 0, asked: now, ttl, load, pendingFrom: 0, error: null, persist: opts.persist }
      if (opts.persist) readPersisted(e, opts.persist)
      this.entries.set(key, e)
    }
    e.asked = now
    e.ttl = ttl
    e.load = load
    this.keepWarm()
    if (opts.fresh || !e.has || e.changedAt > e.at) return this.refresh(e) as Promise<T>
    if (now - e.checked >= ttl) void this.refresh(e).catch(() => undefined)
    return Promise.resolve(e.value as T)
  }

  peek<T>(key: string, persist?: string): T | undefined {
    const e = this.entries.get(key)
    if (e?.has) return e.value as T
    if (e || !persist) return undefined
    const probe = { has: false } as Entry
    readPersisted(probe, persist)
    return probe.has ? (probe.value as T) : undefined
  }

  invalidate(pick: string | ((key: string) => boolean)): void {
    const now = Date.now()
    for (const [key, e] of this.entries) {
      if (typeof pick === 'string' ? !key.startsWith(pick) : !pick(key)) continue
      e.changedAt = now
      if (now - e.asked < WARM_FOR_MS) void this.refresh(e).catch(() => undefined)
    }
  }

  view(): { key: string; ageMs: number | null; ttl: number; loading: boolean; error: string | null }[] {
    const now = Date.now()
    return [...this.entries].map(([key, e]) => ({ key, ageMs: e.has ? now - e.at : null, ttl: e.ttl, loading: !!e.pending, error: e.error }))
  }

  private refresh(e: Entry): Promise<unknown> {
    if (e.pending && e.pendingFrom >= e.changedAt) return e.pending
    const from = Date.now()
    const pending = (async () => e.load())().then(
      (value) => {
        if (from >= e.at) {
          e.value = value
          e.has = true
          e.at = from
        }
        e.checked = Date.now()
        e.error = null
        if (e.persist) writePersisted(e.persist, value)
        return value
      },
      (err: unknown) => {
        e.checked = Date.now()
        e.error = err instanceof Error ? err.message : String(err)
        throw err
      }
    )
    e.pending = pending
    e.pendingFrom = from
    void pending.catch(() => undefined).finally(() => {
      if (e.pending === pending) e.pending = undefined
    })
    return pending
  }

  private keepWarm(): void {
    if (this.timer) return
    this.timer = setInterval(() => {
      const now = Date.now()
      for (const [key, e] of this.entries) {
        if (now - e.asked > FORGET_MS && !e.pending) this.entries.delete(key)
        else if (now - e.asked < WARM_FOR_MS && !e.pending && now - e.checked >= e.ttl) void this.refresh(e).catch(() => undefined)
      }
      if (!this.entries.size && this.timer) {
        clearInterval(this.timer)
        this.timer = null
      }
    }, WARM_TICK_MS)
    this.timer.unref?.()
  }
}

function readPersisted(e: Entry, file: string): void {
  try {
    const at = statSync(file).mtimeMs
    e.value = JSON.parse(readFileSync(file, 'utf8'))
    e.has = true
    e.at = at
    e.checked = 0
  } catch {
  }
}

const writing = new Set<string>()
function writePersisted(file: string, value: unknown): void {
  if (writing.has(file)) return
  let text: string
  try {
    text = JSON.stringify(value)
    mkdirSync(dirname(file), { recursive: true })
  } catch {
    return
  }
  writing.add(file)
  const tmp = `${file}.${process.pid}.tmp`
  writeFile(tmp, text, (err) => {
    try {
      if (!err) renameSync(tmp, file)
    } catch {
    }
    writing.delete(file)
  })
}

export const swr = new Swr()
