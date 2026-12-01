import { createHash } from 'node:crypto'
import type { LiveReply } from '../shared/agent'

const TICK_MS = 200
const FULL_MS = 2000
export const LIVE_WAIT_MAX_MS = 5000

export type LiveAnswer<T = LiveReply | null> = { hash: string; value?: T }

type Watched<T> = { sig: string; hash: string; value: T; readAt: number; waiters: Set<Waiter<T>> }
type Waiter<T> = { since: string | null; done: (a: LiveAnswer<T>) => void; timer: ReturnType<typeof setTimeout> }

const hashOf = (v: unknown) => createHash('sha1').update(JSON.stringify(v)).digest('base64')

export class LiveWaits<T = LiveReply | null> {
  private chats = new Map<string, Watched<T>>()
  private ticker: ReturnType<typeof setInterval> | null = null
  workMs = 0

  constructor(
    private read: (chat: string) => T,
    private sig: (chat: string) => string
  ) {}

  wait(chat: string, since: string | null, waitMs: number): Promise<LiveAnswer<T>> {
    const w = this.check(chat, true)
    if (w.hash !== since) return Promise.resolve({ hash: w.hash, value: w.value })
    return new Promise((resolve) => {
      const waiter: Waiter<T> = {
        since,
        done: (a) => {
          clearTimeout(waiter.timer)
          w.waiters.delete(waiter)
          resolve(a)
          this.idle()
        },
        timer: setTimeout(() => waiter.done({ hash: w.hash, ...(w.hash === since ? {} : { value: w.value }) }), Math.max(0, Math.min(LIVE_WAIT_MAX_MS, waitMs)))
      }
      w.waiters.add(waiter)
      this.ticker ??= setInterval(() => this.tick(), TICK_MS)
    })
  }

  private check(chat: string, force = false): Watched<T> {
    const start = performance.now()
    let w = this.chats.get(chat)
    const sig = this.sig(chat)
    if (!w || force || sig !== w.sig || Date.now() - w.readAt > FULL_MS) {
      const value = this.read(chat)
      const hash = hashOf(value)
      if (!w) this.chats.set(chat, (w = { sig, hash, value, readAt: Date.now(), waiters: new Set() }))
      else Object.assign(w, { sig, hash, value, readAt: Date.now() })
    }
    this.workMs += performance.now() - start
    return w
  }

  private tick(): void {
    for (const [chat, w] of this.chats) {
      if (!w.waiters.size) continue
      try {
        this.check(chat)
      } catch {
        continue
      }
      for (const waiter of [...w.waiters]) if (waiter.since !== w.hash) waiter.done({ hash: w.hash, value: w.value })
    }
  }

  private idle(): void {
    for (const [chat, w] of this.chats) if (!w.waiters.size && Date.now() - w.readAt > 60_000) this.chats.delete(chat)
    if (this.ticker && ![...this.chats.values()].some((w) => w.waiters.size)) {
      clearInterval(this.ticker)
      this.ticker = null
    }
  }
}
