import { readFileSync, unwatchFile, watchFile } from 'node:fs'
import { createRequire } from 'node:module'
import type { BackendMethod } from '../shared/backend'
import { logEvent } from '../backend/events'
import type { Backend, SupervisorState } from './backend'

type BackendClass = typeof Backend
type Supervisor = Pick<Backend, 'call' | 'start' | 'stop' | 'restart' | 'rebuilt' | 'swap' | 'pid'> & {
  detach?: () => SupervisorState | null
  adopt?: (s: SupervisorState) => void
}

const RETRY_MS = 1000
const POLL_MS = 2000

export class HotBackend {
  private impl: Supervisor
  private loaded = ''
  private watching = ''
  private retry: ReturnType<typeof setTimeout> | null = null
  private load = createRequire(__filename)

  constructor(
    Initial: BackendClass,
    private make: (B: BackendClass) => Supervisor
  ) {
    this.impl = make(Initial)
  }

  follow(file: string): void {
    if (this.watching === file) return
    if (this.watching) unwatchFile(this.watching)
    this.watching = file
    watchFile(file, { interval: POLL_MS }, () => this.reload(file))
    this.reload(file)
  }

  reload(file: string): void {
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      return
    }
    if (text === this.loaded) return
    let Next: BackendClass
    let version: number | undefined
    try {
      delete this.load.cache[this.load.resolve(file)]
      const mod = this.load(file) as { Backend?: BackendClass; SUPERVISOR_STATE?: number }
      if (!mod.Backend) throw new Error('it exports no Backend')
      Next = mod.Backend
      version = mod.SUPERVISOR_STATE
    } catch (e) {
      this.loaded = text
      return console.log(`[neurath] backend supervisor: kept the running one; ${file} didn’t load: ${(e as Error).message}`)
    }
    const old = this.impl
    if (!old.detach) {
      this.loaded = text
      return console.log('[neurath] backend supervisor: the running one can’t hand its state over; the new one waits for the next launch')
    }
    const state = old.detach()
    if (!state) {
      this.retry = setTimeout(() => this.reload(file), RETRY_MS)
      return
    }
    try {
      if (state.version !== version) throw new Error(`its state is version ${version ?? 'unknown'}, the running one’s ${state.version}`)
      const next = this.make(Next)
      if (!next.adopt) throw new Error('it can’t take state over')
      next.adopt(state)
      this.impl = next
      this.loaded = text
      logEvent('main.supervisor', { file, inflight: state.inflight.size, queued: state.queue.length })
      console.log(`[neurath] backend supervisor: loaded ${file} (${state.inflight.size} calls in flight carried over)`)
    } catch (e) {
      old.adopt!(state)
      this.loaded = text
      console.log(`[neurath] backend supervisor: kept the running one; the new one couldn’t take over: ${(e as Error).message}`)
    }
  }

  call(method: BackendMethod, args: unknown[], from?: 'main' | 'float'): Promise<unknown> {
    return this.impl.call(method, args, from)
  }

  start(): void {
    this.impl.start()
  }

  stop(): void {
    if (this.watching) unwatchFile(this.watching)
    this.impl.stop()
  }

  restart(): void {
    this.impl.restart()
  }

  rebuilt(): void {
    this.impl.rebuilt()
  }

  swap(names: string[]): void {
    this.impl.swap(names)
  }

  get pid(): number | undefined {
    return this.impl.pid
  }
}
