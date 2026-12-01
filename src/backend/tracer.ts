import { AsyncLocalStorage } from 'node:async_hooks'
import type * as cp from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { monitorEventLoopDelay, PerformanceObserver, performance } from 'node:perf_hooks'
import { promisify } from 'node:util'
import type { SpanAttrs, SpanKind } from '../shared/trace'
import { traceDir, TraceStore, type Rec } from './trace-store'


const on = process.env.HARNESS_DEMO !== '1' && process.env.HARNESS_TRACE !== '0'
export const traceHost = (): string => (process.env.HARNESS_AWAY === '1' ? process.env.HARNESS_AWAY_NAME || 'devbox' : 'mac')
export const BOOT = Math.floor(performance.timeOrigin / 1000)
export const store = new TraceStore(join(traceDir(), traceHost()), traceHost(), on)

interface Open {
  n: number
  root: Open | null
  parent: number
  kind: SpanKind
  name: string
  start: number
  attrs?: SpanAttrs
  done?: Rec[]
  dropped?: Set<number>
  ended?: boolean
}

const als = new AsyncLocalStorage<Open>()
let next = 0
const nowUs = () => (performance.timeOrigin + performance.now()) * 1000

export const traceEnabled = (): boolean => on
export const currentSpan = (): Open | undefined => als.getStore()
export const spanId = (o: { n: number }, boot = BOOT, host = traceHost()): string => `${host}:${boot}:${o.n}`

let costUs = 0
let costN = 0
export const wrapperUs = (): number | null => (costN ? Math.round((costUs / costN) * 100) / 100 : null)

const counts = new Map<string, { kind: SpanKind; n: number; ms: number; max: number }>()
let counted = 0
export const countedCalls = (): number => counted
export function countCall(kind: SpanKind, name: string, ms: number): void {
  if (!on) return
  const key = `${kind}\0${name}`
  const c = counts.get(key)
  counted++
  if (c) {
    c.n++
    c.ms += ms
    c.max = Math.max(c.max, ms)
  } else counts.set(key, { kind, n: 1, ms, max: ms })
}

export function open(kind: SpanKind, name: string, attrs?: SpanAttrs, parent: Open | null | undefined = als.getStore()): Open {
  const t = performance.now()
  const o: Open = { n: ++next, root: parent ? (parent.root ?? parent) : null, parent: parent?.n ?? 0, kind, name, start: nowUs(), attrs }
  if (!o.root) {
    o.done = []
    o.dropped = new Set()
  }
  costUs += (performance.now() - t) * 1000
  return o
}

let pendingRoots = 0
export const pendingSpans = (): number => pendingRoots

export function end(o: Open, ok = true, attrs?: SpanAttrs): void {
  if (o.ended) return
  const t = performance.now()
  o.ended = true
  const rec: Rec = { n: o.n, parent: o.parent, root: o.root?.n ?? o.n, kind: o.kind, ok, name: o.name, start: o.start, dur: nowUs() - o.start, boot: BOOT, attrs: attrs ? { ...o.attrs, ...attrs } : o.attrs }
  const root = o.root
  if (root && !root.ended) root.done!.push(rec)
  else if (root) store.add([rec])
  else commit(o, rec)
  costUs += (performance.now() - t) * 1000
  costN++
}

export function drop(o: Open, why: string): void {
  if (o.ended) return
  const root = o.root ?? o
  o.ended = true
  root.dropped?.add(o.n)
  countCall(o.kind, `${o.name}${why ? ` (${why})` : ''}`, (nowUs() - o.start) / 1000)
}

function commit(root: Open, rec: Rec): void {
  const done = root.done ?? []
  root.done = undefined
  const dropped = root.dropped
  if (dropped?.size) {
    const parentOf = new Map(done.map((r) => [r.n, r.parent]))
    const gone = (n: number): boolean => {
      for (let x = n; x; x = parentOf.get(x) ?? 0) if (dropped.has(x)) return true
      return false
    }
    store.add([...done.filter((r) => !gone(r.n)), rec])
  } else store.add(done.length ? [...done, rec] : [rec])
}

export function inSpan<T>(kind: SpanKind, name: string, attrs: SpanAttrs | undefined, fn: (o: Open) => T): T {
  if (!on) return fn(null as unknown as Open)
  const o = open(kind, name, attrs)
  let result: T
  try {
    result = als.run(o, () => fn(o))
  } catch (e) {
    end(o, false, { err: errText(e) })
    throw e
  }
  if (result instanceof Promise)
    return result.then(
      (v) => (end(o, true), v),
      (e) => {
        end(o, false, { err: errText(e) })
        throw e
      }
    ) as T
  end(o, true)
  return result
}

export function record(kind: SpanKind, name: string, startUs: number, durUs: number, attrs?: SpanAttrs, opts: { ok?: boolean; parent?: number; root?: number } = {}): number {
  if (!on) return 0
  const n = ++next
  store.add([{ n, parent: opts.parent ?? 0, root: opts.root ?? n, kind, ok: opts.ok ?? true, name, start: startUs, dur: Math.max(0, durUs), boot: BOOT, attrs }])
  return n
}
export const newSpanNumber = (): number => ++next

export async function traced<T>(kind: SpanKind, name: string, attrs: SpanAttrs | undefined, fn: () => Promise<T>, after?: (value: T, ms: number) => SpanAttrs | null): Promise<T> {
  if (!on) return fn()
  const o = open(kind, name, attrs)
  const lag0 = lagMs()
  try {
    const v = await als.run(o, fn)
    const extra = after?.(v, (nowUs() - o.start) / 1000)
    if (extra === null) drop(o, 'unchanged')
    else {
      const lag = Math.round(lagMs() - lag0)
      end(o, true, lag > 0 ? { ...extra, lag } : extra)
    }
    return v
  } catch (e) {
    end(o, false, { err: errText(e) })
    throw e
  }
}

export function approxBytes(v: unknown, cap = 65_536): number {
  let n = 0
  const walk = (x: unknown): void => {
    if (n > cap) return
    if (x === null || x === undefined) n += 4
    else if (typeof x === 'string') n += x.length + 2
    else if (typeof x === 'number' || typeof x === 'boolean') n += 5
    else if (Buffer.isBuffer(x)) n += x.length
    else if (Array.isArray(x)) {
      n += 2
      for (const y of x) {
        walk(y)
        if (n > cap) return
      }
    } else if (typeof x === 'object') {
      n += 2
      for (const k in x as Record<string, unknown>) {
        n += k.length + 4
        walk((x as Record<string, unknown>)[k])
        if (n > cap) return
      }
    }
  }
  walk(v)
  return Math.min(n, cap)
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 120)

const RES = 50
const loop = monitorEventLoopDelay({ resolution: RES })
if (on) loop.enable()
let lagBefore = 0
const lagNow = () => (loop.count ? (loop.mean * loop.count) / 1e6 - loop.count * RES : 0)
export const lagMs = (): number => lagBefore + lagNow()

let gcN = 0
let gcMs = 0
if (on) {
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        gcN++
        gcMs += e.duration
      }
    }).observe({ entryTypes: ['gc'] })
  } catch {
  }
  let cpu = process.cpuUsage()
  let t0 = nowUs()
  setInterval(() => {
    const t = nowUs()
    const c = process.cpuUsage(cpu)
    cpu = process.cpuUsage()
    const m = process.memoryUsage()
    record('sample', 'backend', t0, t - t0, {
      heapMB: Math.round(m.heapUsed / 1048576),
      rssMB: Math.round(m.rss / 1048576),
      extMB: Math.round(m.external / 1048576),
      gcN,
      gcMs: Math.round(gcMs),
      cpuMs: Math.round((c.user + c.system) / 1000),
      lagP99: Math.max(0, Math.round(loop.percentile(99) / 1e6 - RES)),
      lagMax: Math.max(0, Math.round(loop.max / 1e6 - RES))
    })
    lagBefore += lagNow()
    loop.reset()
    gcN = 0
    gcMs = 0
    for (const [key, v] of counts) record('count', `${v.kind} ${key.split('\0')[1]}`, t0, t - t0, { calls: v.n, ms: Math.round(v.ms), maxMs: Math.round(v.max) })
    counts.clear()
    t0 = t
  }, 10_000).unref()
}

export function booted(what: string, attrs?: SpanAttrs): void {
  record('boot', what, performance.timeOrigin * 1000, performance.now() * 1000, { pid: process.pid, ...attrs })
}

const SSH_VALUE_FLAGS = new Set(['-o', '-p', '-i', '-l', '-S', '-L', '-R', '-D', '-F', '-J', '-E', '-c', '-m', '-O', '-b', '-e', '-w', '-W', '-Q', '-B'])
function procAttrs(file: string, args: readonly string[]): { name: string; attrs: SpanAttrs } {
  const cmd = basename(file)
  if (cmd === 'ssh') {
    let host = ''
    let lane = ''
    let path = ''
    for (let i = 0; i < args.length; i++) {
      const a = args[i]
      if (a === '-o' && args[i + 1]?.startsWith('ControlPath=')) path = args[i + 1].slice(12)
      if (SSH_VALUE_FLAGS.has(a)) i++
      else if (!a.startsWith('-')) {
        host = a
        break
      }
    }
    if (path) lane = basename(path).split('.').pop() ?? ''
    const sock = path.replace('%n', host).replace(/^~/, homedir())
    const remote = args.slice(args.indexOf(host) + 1).join(' ')
    return { name: `ssh ${host}`, attrs: { host, ...(lane ? { lane, reused: sock && existsSync(sock) ? 1 : 0 } : {}), cmd: remote.slice(0, 80) } }
  }
  const first = args.find((a) => !a.startsWith('-')) ?? ''
  const sub = cmd === 'git' || cmd === 'npm' || cmd === 'gh' || cmd === 'node' || cmd === 'npx' ? ` ${basename(first)}` : ''
  return { name: `${cmd}${sub}`, attrs: { args: args.join(' ').slice(0, 80) } }
}

type Child = cp.ChildProcess
function watchChild(o: Open | null, child: Child): Child {
  if (!o) return child
  const emit = child.emit
  child.emit = function (this: Child, event: string | symbol, ...args: unknown[]) {
    if (event === 'error') end(o, false, { err: errText(args[0]) })
    else if (event === 'close') {
      const [code, signal] = args as [number | null, NodeJS.Signals | null]
      end(o, code === 0, code !== null ? { code } : { signal: String(signal) })
    }
    return (emit as (this: Child, e: string | symbol, ...a: unknown[]) => boolean).apply(this, [event, ...args])
  } as Child['emit']
  return child
}
const argList = (a: unknown): string[] => (Array.isArray(a) ? a.map(String) : [])

const G = globalThis as { __neurathTracedCp?: boolean }
if (on && !G.__neurathTracedCp) {
  G.__neurathTracedCp = true
  const realCp = createRequire(__filename)('node:child_process') as Record<string, unknown>
  const mod = realCp as Record<string, (...a: unknown[]) => unknown>
  const real = { spawn: mod.spawn, execFile: mod.execFile, exec: mod.exec, spawnSync: mod.spawnSync, execFileSync: mod.execFileSync, execSync: mod.execSync }
  const start = (file: string, args: string[]) => {
    const { name, attrs } = procAttrs(file, args)
    return open('proc', name, attrs)
  }
  const patch = (name: string, f: unknown) => {
    try {
      Object.defineProperty(realCp, name, { value: f, writable: true, configurable: true, enumerable: true })
    } catch {
      mod[name] = f as (...a: unknown[]) => unknown
    }
  }
  patch('spawn', function (this: unknown, file: string, ...rest: unknown[]) {
    return watchChild(start(file, argList(rest[0])), real.spawn.call(this, file, ...rest) as Child)
  })
  const execFile = function (this: unknown, file: string, ...rest: unknown[]) {
    return watchChild(start(file, argList(rest[0])), real.execFile.call(this, file, ...rest) as Child)
  }
  const exec = function (this: unknown, command: string, ...rest: unknown[]) {
    const [file, ...args] = String(command).split(/\s+/)
    return watchChild(start(file, args), real.exec.call(this, command, ...rest) as Child)
  }
  for (const [f, name] of [[execFile, 'execFile'], [exec, 'exec']] as const) {
    const custom = (...args: unknown[]) => {
      let child: Child | undefined
      const p = new Promise((res, rej) => {
        child = (f as (...a: unknown[]) => Child)(...args, (err: (Error & { stdout?: unknown; stderr?: unknown }) | null, stdout: unknown, stderr: unknown) => {
          if (err) {
            err.stdout = stdout
            err.stderr = stderr
            rej(err)
          } else res({ stdout, stderr })
        })
      }) as Promise<unknown> & { child?: Child }
      p.child = child
      return p
    }
    Object.defineProperty(f, promisify.custom, { value: custom })
    patch(name, f)
  }
  const sync =
    (name: 'spawnSync' | 'execFileSync' | 'execSync') =>
    function (this: unknown, file: string, ...rest: unknown[]) {
      const [f, args] = name === 'execSync' ? [String(file).split(/\s+/)[0], String(file).split(/\s+/).slice(1)] : [file, argList(rest[0])]
      const o = start(f, args)
      try {
        const r = real[name].call(this, file, ...rest) as { status?: number | null }
        end(o, name !== 'spawnSync' || r?.status === 0, name === 'spawnSync' ? { code: r?.status ?? -1 } : undefined)
        return r
      } catch (e) {
        end(o, false, { err: errText(e) })
        throw e
      }
    }
  patch('spawnSync', sync('spawnSync'))
  patch('execFileSync', sync('execFileSync'))
  patch('execSync', sync('execSync'))

  const realFetch = globalThis.fetch
  if (realFetch)
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      let url: URL | null = null
      try {
        url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      } catch {
      }
      const o = open('fetch', `${init?.method ?? 'GET'} ${url ? `${url.host}${url.pathname.split('/').slice(0, 3).join('/')}` : '?'}`)
      try {
        const r = await realFetch(input, init)
        end(o, r.ok, { status: r.status, ...(r.headers.get('content-length') ? { bytes: Number(r.headers.get('content-length')) } : {}) })
        return r
      } catch (e) {
        end(o, false, { err: errText(e) })
        throw e
      }
    }) as typeof fetch
}
