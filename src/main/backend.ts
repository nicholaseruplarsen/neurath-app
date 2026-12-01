import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { BackendMethod, BackendNotice, BackendReply, BackendStatus } from '../shared/backend'
import { addedMethods, methodNames } from '../shared/backend-methods'
import { tierOf } from '../shared/control'
import { logEvent } from '../backend/events'

export const SUPERVISOR_STATE = 1
const ACT_DRAIN_MS = 30_000
const ACT_WAIT_MS = 60_000

const STABLE_MS = 30_000
const MAX_DELAY_MS = 30_000
const REBUILT_GAP_MS = 240_000
const STANDBY_READY_MS = 15_000
const WARM_MS = 10_000
const DRAIN_MS = 3000
const WARM_KEEP_MS = 60_000
const WARM_MAX = 40
const NOT_WARMED = new Set(['agent.live', 'terminal.read', 'terminal.tail', 'journal.profile', 'ui.screenshot', 'ui.state', 'ui.settings', 'sessions.searchAll', 'sessions.export', 'hosts.check', 'files.search', 'messages.search'])

export interface BackendChild {
  readonly pid?: number
  on(event: 'message', fn: (msg: BackendReply | BackendNotice) => void): unknown
  on(event: 'exit', fn: () => void): unknown
  postMessage(msg: unknown): void
  kill(): boolean
}

interface Pending {
  method: BackendMethod
  args: unknown[]
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  deaths: number
  held?: boolean
  to?: BackendChild
  from?: 'main' | 'float'
}

export interface SupervisorState {
  version: number
  child: BackendChild | null
  ready: boolean
  nextId: number
  queue: Pending[]
  inflight: Map<number, Pending>
  stopping: boolean
  crashes: number
  rebuiltAt: number
  rebuiltWaiting: boolean
  methods?: string[] | null
  recent: Map<string, { method: BackendMethod; args: unknown[]; at: number }>
}

export class Backend {
  private detached = false
  private gen = 0
  private child: BackendChild | null = null
  private ready = false
  private nextId = 1
  private queue: Pending[] = []
  private inflight = new Map<number, Pending>()
  private stopping = false
  private crashes = 0
  private stable: ReturnType<typeof setTimeout> | null = null
  private again: ReturnType<typeof setTimeout> | null = null
  private rebuiltAt = 0
  private rebuiltLater: ReturnType<typeof setTimeout> | null = null
  private actWaitSince = 0
  private handing = false
  private rebuiltDuring = false
  private methods: string[] | null = null
  private recent = new Map<string, { method: BackendMethod; args: unknown[]; at: number }>()
  private held: Pending[] = []

  constructor(
    private entry: () => string,
    private onStatus: (s: BackendStatus) => void,
    private fork: (entry: string, standby: boolean) => BackendChild
  ) {}

  private listen(child: BackendChild, notice: (n: BackendNotice) => void): void {
    const gen = this.gen
    child.on('message', (msg) => {
      if (gen !== this.gen) return
      if (!('id' in msg)) return notice(msg)
      const p = this.inflight.get(msg.id)
      if (!p) return
      this.inflight.delete(msg.id)
      if (msg.ok) p.resolve(msg.value)
      else if (!p.held && /unknown backend method/.test(msg.error) && (this.rebuiltLater || this.handing || this.rebuiltDuring)) this.hold(p)
      else p.reject(new Error(msg.error))
    })
  }

  private hold(p: Pending): void {
    p.held = true
    this.held.push(p)
    logEvent('backend.heldForRebuild', { method: p.method })
    if (!this.rebuiltLater) return
    clearTimeout(this.rebuiltLater)
    this.rebuiltLater = null
    console.log(`[neurath] backend: the window called ${p.method}, which only the rebuilt backend has; restarting it now instead of after the gap`)
    this.go()
  }

  private release(): void {
    if (!this.held.length) return
    this.queue.push(...this.held.splice(0))
    this.flush()
  }

  start(): void {
    if (this.again) clearTimeout(this.again)
    this.again = null
    this.ready = false
    this.methods = this.sourceMethods()
    const child = this.fork(this.entry(), false)
    this.child = child
    this.attach(child)
  }

  private attach(child: BackendChild): void {
    this.listen(child, (n) => {
      if (!('ready' in n)) return
      if (n.standby) child.postMessage({ activate: true })
      this.live(child)
    })
    this.watchExit(child)
  }

  detach(): SupervisorState | null {
    if (this.handing || this.detached) return null
    this.detached = true
    this.gen++
    for (const t of [this.stable, this.again, this.rebuiltLater]) if (t) clearTimeout(t)
    this.queue.unshift(...this.held.splice(0))
    const state: SupervisorState = {
      version: SUPERVISOR_STATE,
      child: this.child,
      ready: this.ready,
      nextId: this.nextId,
      queue: this.queue,
      inflight: this.inflight,
      stopping: this.stopping,
      crashes: this.crashes,
      rebuiltAt: this.rebuiltAt,
      rebuiltWaiting: !!(this.rebuiltLater || this.again),
      methods: this.methods,
      recent: this.recent
    }
    this.child = null
    this.ready = false
    return state
  }

  adopt(s: SupervisorState): void {
    if (s.version !== SUPERVISOR_STATE) throw new Error(`supervisor state ${s.version} isn't ${SUPERVISOR_STATE}`)
    this.detached = false
    this.gen++
    this.nextId = s.nextId
    this.queue = s.queue
    this.inflight = s.inflight
    this.stopping = s.stopping
    this.crashes = s.crashes
    this.rebuiltAt = s.rebuiltAt
    this.methods = s.methods ?? null
    this.recent = s.recent
    this.child = s.child
    if (!s.child) {
      if (s.rebuiltWaiting && !s.stopping) this.start()
      return
    }
    this.attach(s.child)
    if (s.ready) this.live(s.child)
    if (s.rebuiltWaiting) this.rebuilt()
  }

  private live(child: BackendChild): void {
    this.child = child
    this.ready = true
    if (this.stable) clearTimeout(this.stable)
    this.stable = setTimeout(() => (this.crashes = 0), STABLE_MS)
    this.onStatus('ready')
    this.flush()
    if (!this.handing) this.release()
  }

  private watchExit(child: BackendChild): void {
    const gen = this.gen
    child.on('exit', () => {
      if (gen !== this.gen) return
      if (this.child !== child) return this.requeue(false, child)
      this.child = null
      this.ready = false
      if (this.stable) clearTimeout(this.stable)
      this.requeue(true, child)
      if (this.stopping) return
      this.onStatus('restarting')
      const delay = Math.min(MAX_DELAY_MS, 200 * 2 ** this.crashes++)
      this.again = setTimeout(() => this.start(), delay)
    })
  }

  restart(): void {
    if (this.rebuiltLater) clearTimeout(this.rebuiltLater)
    this.rebuiltLater = null
    this.rebuiltAt = Date.now()
    const old = this.child
    if (!old) return this.start()
    this.child = null
    this.ready = false
    if (this.stable) clearTimeout(this.stable)
    this.requeue(false, old)
    this.onStatus('restarting')
    old.kill()
    this.start()
  }

  private sourceMethods(): string[] | null {
    try {
      return methodNames(readFileSync(join(dirname(this.entry()), '..', '..', 'src', 'shared', 'backend.ts'), 'utf8'))
    } catch {
      return null
    }
  }

  rebuilt(gapMs = REBUILT_GAP_MS): void {
    if (!this.child || !this.ready) return this.restart()
    if (this.handing) {
      this.rebuiltDuring = true
      return
    }
    const added = addedMethods(this.methods, this.sourceMethods() ?? [])
    if (added.length) {
      gapMs = 0
      if (this.rebuiltLater) clearTimeout(this.rebuiltLater)
      this.rebuiltLater = null
      logEvent('backend.newMethods', { added: added.slice(0, 20) })
      console.log(`[neurath] backend: the rebuild adds ${added.slice(0, 4).join(', ')}${added.length > 4 ? ` and ${added.length - 4} more` : ''}; handing over now instead of after the gap`)
    }
    if (this.rebuiltLater) return
    const wait = this.rebuiltAt + gapMs - Date.now()
    if (wait <= 0) return this.go()
    console.log(`[neurath] backend: rebuilt again; restarting it in ${Math.ceil(wait / 1000)} s, with every change until then`)
    this.rebuiltLater = setTimeout(() => this.go(), wait)
  }

  private go(): void {
    this.rebuiltLater = null
    if (this.handing) {
      this.rebuiltDuring = true
      return
    }
    const acting = [...this.inflight.values()].filter((p) => p.to === this.child && p.from !== 'main' && ['act', 'confirm'].includes(tierOf(p.method, p.args)))
    if (acting.length && Date.now() - (this.actWaitSince ||= Date.now()) < ACT_WAIT_MS) {
      this.rebuiltLater = setTimeout(() => this.go(), 1000)
      return
    }
    if (this.actWaitSince) console.log(`[neurath] backend: restart waited ${Math.round((Date.now() - this.actWaitSince) / 1000)} s for the window's ${acting.length ? `${acting[0].method} (still running)` : 'calls'} to finish`)
    this.actWaitSince = 0
    this.rebuiltAt = Date.now()
    this.methods = this.sourceMethods()
    if (process.env.HARNESS_BACKEND_HANDOVER === '0' || !this.child || !this.ready) return this.restart()
    void this.handover()
  }

  private async handover(): Promise<void> {
    this.handing = true
    const t0 = performance.now()
    const ms = () => Math.round(performance.now() - t0)
    const old = this.child!
    const next = this.fork(this.entry(), true)
    try {
      const notices: ((n: BackendNotice) => void)[] = []
      const oldNotices: ((n: BackendNotice) => void)[] = []
      this.listen(next, (n) => notices.forEach((f) => f(n)))
      const notice = <K extends 'ready' | 'active' | 'retired'>(child: BackendChild | null, key: K, timeoutMs: number) =>
        new Promise<Extract<BackendNotice, Record<K, true>> | null>((resolve) => {
          const timer = setTimeout(() => resolve(null), timeoutMs)
          const f = (n: BackendNotice) => {
            if (!(key in n)) return
            clearTimeout(timer)
            resolve(n as Extract<BackendNotice, Record<K, true>>)
          }
          if (child === next) notices.push(f)
          else oldNotices.push(f)
        })
      this.oldListener(old, (n) => oldNotices.forEach((f) => f(n)))
      let died = false
      next.on('exit', () => (died = true))
      const ready = await notice(next, 'ready', STANDBY_READY_MS)
      if (!ready || died || this.child !== old) {
        console.log(`[neurath] backend: the rebuilt backend ${died ? 'stopped' : 'didn’t answer'} before taking over; restarting instead`)
        this.drop(next)
        next.kill()
        if (this.child === old) this.restart()
        return
      }
      const readyMs = ms()
      if (!ready.standby) {
        this.switchTo(old, next)
        old.kill()
        console.log(`[neurath] backend: switched to the rebuilt backend in ${ms()} ms (it can't stand by, so no warming)`)
        return
      }
      const warmed = await this.warm(next)
      const warmMs = ms() - readyMs
      old.postMessage({ retire: true })
      await notice(old, 'retired', 1000)
      this.switchTo(old, next)
      const switchedMs = ms()
      const drainStart = performance.now()
      const onOld = () => [...this.inflight.values()].filter((p) => p.to === old)
      const acting = (ps: Pending[]) => ps.filter((p) => tierOf(p.method, p.args) !== 'read')
      for (;;) {
        const left = onOld()
        const waited = performance.now() - drainStart
        if (!left.length || (waited >= DRAIN_MS && !acting(left).length) || waited >= ACT_DRAIN_MS) break
        await sleep(25)
      }
      const resent = onOld()
      old.kill()
      next.postMessage({ activate: true })
      await notice(next, 'active', 2000)
      const drainMs = Math.round(performance.now() - drainStart)
      logEvent('backend.handover', { from: old.pid ?? null, to: next.pid ?? null, switchedMs, readyMs, warmed, drainMs, resent: resent.map((p) => p.method).slice(0, 20), cutActs: acting(resent).map((p) => p.method) })
      console.log(`[neurath] backend: handed over to the rebuilt backend, answering ${switchedMs} ms after the build (ready ${readyMs} ms, ${warmed} reads warmed in ${warmMs} ms); old one drained in ${drainMs} ms`)
    } catch (e) {
      console.log(`[neurath] backend: handover failed (${(e as Error).message}); restarting instead`)
      if (this.child !== next) {
        this.drop(next)
        next.kill()
        this.restart()
      }
    } finally {
      this.handing = false
      this.release()
      if (this.rebuiltDuring) {
        this.rebuiltDuring = false
        this.rebuilt()
      }
    }
  }

  private drop(child: BackendChild): void {
    for (const [id, p] of this.inflight) if (p.to === child) this.inflight.delete(id)
  }

  private oldListener(old: BackendChild, f: (n: BackendNotice) => void): void {
    old.on('message', (msg) => {
      if (!('id' in msg)) f(msg)
    })
  }

  private switchTo(old: BackendChild, next: BackendChild): void {
    if (this.child !== old) return
    this.watchExit(next)
    this.live(next)
  }

  private async warm(next: BackendChild): Promise<number> {
    const now = Date.now()
    const reads = [...this.recent.values()].filter((r) => now - r.at < WARM_KEEP_MS)
    if (!reads.length) return 0
    const pending = new Set(reads.map((r) => r.method))
    const done = Promise.allSettled(
      reads.map(
        (r) =>
          new Promise((resolve, reject) => {
            const id = this.nextId++
            this.inflight.set(id, { method: r.method, args: r.args, resolve, reject, deaths: 0, to: next })
            next.postMessage({ id, method: r.method, args: r.args })
          }).finally(() => pending.delete(r.method))
      )
    )
    const all = await Promise.race([done.then(() => true), sleep(WARM_MS).then(() => false)])
    if (!all) console.log(`[neurath] backend: the rebuilt backend takes over before warming finished (${WARM_MS / 1000} s); still warming: ${[...pending].join(', ')}`)
    return reads.length
  }

  private remember(method: BackendMethod, args: unknown[]): void {
    const [m, a] = method === ('poll.ifChanged' as BackendMethod) ? [args[0] as BackendMethod, Array.isArray(args[1]) ? (args[1] as unknown[]) : []] : [method, args]
    if (NOT_WARMED.has(m) || tierOf(m, a) !== 'read') return
    let key: string
    try {
      key = JSON.stringify([m, a])
    } catch {
      return
    }
    if (key.length > 2000) return
    this.recent.delete(key)
    this.recent.set(key, { method: m, args: a, at: Date.now() })
    if (this.recent.size > WARM_MAX) this.recent.delete(this.recent.keys().next().value!)
  }

  swap(names: string[]): void {
    if (this.rebuiltLater || this.handing) return
    const child = this.child
    if (!child || !this.ready) return this.rebuilt()
    const t = performance.now()
    this.call('hot.swap', [names]).then(
      () => console.log(`[neurath] backend: swapped ${names.join(', ')}, answering again ${Math.round(performance.now() - t)} ms after the build`),
      (e: Error) => {
        console.log(`[neurath] backend: replacing it instead of swapping ${names.join(', ')}: ${e.message}`)
        if (this.child === child) this.rebuilt()
      }
    )
  }

  private requeue(died: boolean, from: BackendChild): void {
    const again: Pending[] = []
    for (const [id, p] of this.inflight) {
      if (p.to !== from) continue
      this.inflight.delete(id)
      if (died && ++p.deaths >= 2) {
        logEvent('backend.callLost', { method: p.method, why: 'the backend stopped twice while answering it' })
        p.reject(new Error(`The backend stopped twice while answering ${p.method}, so it wasn’t asked again`))
      } else again.push(p)
    }
    this.queue.unshift(...again)
    this.flush()
  }

  stop(): void {
    this.stopping = true
    if (this.again) clearTimeout(this.again)
    if (this.rebuiltLater) clearTimeout(this.rebuiltLater)
    this.child?.kill()
  }

  get pid(): number | undefined {
    return this.child?.pid
  }

  call(method: BackendMethod, args: unknown[], from?: 'main' | 'float'): Promise<unknown> {
    this.remember(method, args)
    return new Promise((resolve, reject) => {
      this.queue.push({ method, args, resolve, reject, deaths: 0, from })
      this.flush()
    })
  }

  private flush(): void {
    if (!this.ready || !this.child) return
    for (const p of this.queue.splice(0)) {
      const id = this.nextId++
      p.to = this.child
      this.inflight.set(id, p)
      this.child.postMessage({ id, method: p.method, args: p.args, ...(p.from ? { from: p.from } : {}) })
    }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
