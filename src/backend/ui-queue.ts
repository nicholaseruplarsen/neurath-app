import { randomUUID } from 'node:crypto'

const WAIT_MS = 10_000
const POLLER_FRESH_MS = 5_000
export const HOLD_MS = 25_000

type Pending = { id: string; action: string; args: unknown[]; at: number; taken: boolean; done: (r: { ok: boolean; value: unknown }) => void }
type Job = { id: string; action: string; args: unknown[] }

export interface UiPoller {
  window: string
  visible: boolean
  focusedAt: number
}

export type Seen = UiPoller & { seen: number }

export function bestWindow(pollers: Iterable<Seen>, waiting: ReadonlySet<string>, now: number): string | null {
  let best: Seen | null = null
  for (const p of pollers) {
    if (!waiting.has(p.window) && now - p.seen > POLLER_FRESH_MS) continue
    if (!best || (p.visible && !best.visible) || (p.visible === best.visible && p.focusedAt > best.focusedAt)) best = p
  }
  return best?.window ?? null
}

export class UiQueue {
  private pending: Pending[] = []
  private pollers = new Map<string, Seen>()
  private waiters = new Map<string, (job: Job | null) => void>()

  private holdMs: number

  constructor(holdMs = HOLD_MS) {
    this.holdMs = holdMs
  }

  run(action: string, args: unknown[]): Promise<unknown> {
    if (!action.startsWith('ui.')) throw new Error(`${action} isn’t a window action`)
    return new Promise((resolve, reject) => {
      const p: Pending = {
        id: randomUUID(),
        action,
        args: Array.isArray(args) ? args : [],
        at: Date.now(),
        taken: false,
        done: (r) => (r.ok ? resolve(r.value) : reject(new Error(String(r.value))))
      }
      this.pending.push(p)
      setTimeout(() => {
        if (!this.pending.includes(p)) return
        this.pending = this.pending.filter((x) => x !== p)
        reject(new Error(p.taken ? `The window took ${action} but didn’t answer within 10 s` : 'No Neurath window took it within 10 s: is the window open?'))
      }, WAIT_MS).unref?.()
      this.handToHeldCall()
    })
  }

  private seenWindow(): string | null {
    const now = Date.now()
    const waiting = new Set(this.waiters.keys())
    for (const [id, p] of this.pollers) if (!waiting.has(id) && now - p.seen > POLLER_FRESH_MS) this.pollers.delete(id)
    return bestWindow(this.pollers.values(), waiting, now)
  }

  private take(window: string | undefined): Job | null {
    const p = this.pending.find((x) => !x.taken)
    if (!p) return null
    const seen = this.seenWindow()
    if (seen && window !== seen) return null
    p.taken = true
    return { id: p.id, action: p.action, args: p.args }
  }

  private handToHeldCall(): void {
    const seen = this.seenWindow()
    const id = seen ? (this.waiters.has(seen) ? seen : undefined) : this.waiters.keys().next().value
    if (id === undefined) return
    const job = this.take(seen ? id : undefined)
    if (!job) return
    const resolve = this.waiters.get(id)!
    resolve(job)
  }

  next(poller?: Partial<UiPoller> | null): Promise<Job | null> {
    const window = poller && typeof poller.window === 'string' ? poller.window : undefined
    if (window !== undefined) this.pollers.set(window, { window, visible: poller!.visible === true, focusedAt: Number(poller!.focusedAt) || 0, seen: Date.now() })
    const ready = this.take(window)
    if (ready || this.holdMs <= 0) return Promise.resolve(ready)
    const key = window ?? `anon-${randomUUID()}`
    this.waiters.get(key)?.(null)
    return new Promise((resolve) => {
      const finish = (job: Job | null): void => {
        clearTimeout(timer)
        if (this.waiters.get(key) === finish) this.waiters.delete(key)
        const p = this.pollers.get(key)
        if (p) p.seen = Date.now()
        resolve(job)
      }
      const timer = setTimeout(() => finish(null), this.holdMs)
      timer.unref?.()
      this.waiters.set(key, finish)
    })
  }

  done(id: string, ok: boolean, value: unknown): void {
    const p = this.pending.find((x) => x.id === id)
    if (!p) return
    this.pending = this.pending.filter((x) => x !== p)
    p.done({ ok: ok === true, value })
  }
}
