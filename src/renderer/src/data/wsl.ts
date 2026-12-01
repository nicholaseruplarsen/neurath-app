import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { WslHistory, WslPoint, WslSample, WslView } from '../../../shared/wsl-monitor'
import type { BoxStats } from '../../../shared/venture'
import type { OverviewData } from './venture-overview'

const KEEP = 150
const STALE_AFTER_STEPS = 5

export interface WslLive {
  view: WslView | null
  samples: WslSample[]
  error: string | null
  backendPredatesStream: boolean
  stale: boolean
}

let state: WslLive = { view: null, samples: [], error: null, backendPredatesStream: false, stale: true }
const subs = new Set<(s: WslLive) => void>()
let running = false
let staleTimer: ReturnType<typeof setTimeout> | null = null

function set(next: Partial<WslLive>): void {
  state = { ...state, ...next }
  for (const f of subs) f(state)
}

function greyOutIfSilent(stepMs: number): void {
  if (staleTimer) clearTimeout(staleTimer)
  staleTimer = setTimeout(() => set({ stale: true }), stepMs * STALE_AFTER_STEPS)
}

async function loop(): Promise<void> {
  if (running) return
  running = true
  let failures = 0
  while (subs.size) {
    if (document.hidden) {
      await whenShown()
      continue
    }
    const since = state.samples[state.samples.length - 1]?.t ?? 0
    try {
      const v = await window.neurath.call<WslView | null>('wsl.watch', since, fullSubs > 0)
      failures = 0
      if (!v) {
        set({ view: null, error: 'Demo mode: no box to watch', stale: true })
        break
      }
      if (v.unset) {
        set({ view: { ...v, samples: [] }, samples: [], error: null, stale: true })
        break
      }
      const fresh = v.samples.filter((s) => s.t > since)
      const samples = fresh.length ? [...state.samples, ...fresh].slice(-KEEP) : state.samples
      set({ view: { ...v, samples: [] }, samples, error: null, backendPredatesStream: false, stale: v.state !== 'live' })
      if (v.state === 'live') greyOutIfSilent(v.stepMs)
      const answeredAtOnceWithoutStream = v.state !== 'live' && !fresh.length
      if (answeredAtOnceWithoutStream) await sleep(3000)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      const missing = /unknown backend method wsl\.watch/i.test(msg)
      set({ error: missing ? null : msg, backendPredatesStream: missing, stale: true })
      failures++
      await sleep(missing ? 15_000 : Math.min(30_000, 2000 * failures))
    }
  }
  running = false
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const whenShown = () =>
  new Promise<void>((resolve) => {
    const shown = () => {
      if (document.hidden) return
      document.removeEventListener('visibilitychange', shown)
      resolve()
    }
    document.addEventListener('visibilitychange', shown)
  })

let fullSubs = 0
const askFull = () => void window.neurath.call('wsl.watch', (state.samples[state.samples.length - 1]?.t ?? 1) - 1, true).catch(() => undefined)

export const WSL_RANGES = [
  { key: '2m', s: 120 },
  { key: '10m', s: 600 },
  { key: '30m', s: 1800 },
  { key: '1h', s: 3600 }
] as const
export type WslRange = (typeof WSL_RANGES)[number]['key']
export const WSL_RANGE_KEY = 'wsl.range'

const historyByRange = new Map<number, WslHistory>()

export function useWslHistory(seconds: number, live: WslLive): { history: WslHistory | null; error: string | null } {
  const [base, setBase] = useState<WslHistory | null>(historyByRange.get(seconds) ?? null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let gone = false
    setBase(historyByRange.get(seconds) ?? null)
    window.neurath
      .call<WslHistory | null>('wsl.history', seconds)
      .then((h) => {
        if (gone || !h) return
        historyByRange.set(seconds, h)
        setBase(h)
        setError(null)
      })
      .catch((e) => !gone && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      gone = true
    }
  }, [seconds])
  const history = useMemo(() => {
    if (!base) return null
    const lastT = base.points[base.points.length - 1]?.t ?? 0
    const pushedSince: WslPoint[] = live.samples.map((s) => s.point).filter((p): p is WslPoint => !!p && p.t > lastT)
    if (!pushedSince.length) return base
    const end = pushedSince[pushedSince.length - 1].t
    return { ...base, points: [...base.points, ...pushedSince].filter((p) => p.t > end - seconds * 1000) }
  }, [base, live.samples, seconds])
  return { history, error }
}

export function onWslLive(f: (s: WslLive) => void): () => void {
  subs.add(f)
  f(state)
  void loop()
  return () => void subs.delete(f)
}

export function useWslSelect<T>(pick: (s: WslLive) => T): T {
  const pickRef = useRef(pick)
  pickRef.current = pick
  const [value, setValue] = useState(() => pick(state))
  const shown = useRef(JSON.stringify(value))
  useEffect(
    () =>
      onWslLive((s) => {
        const next = pickRef.current(s)
        const json = JSON.stringify(next)
        if (json === shown.current) return
        shown.current = json
        setValue(next)
      }),
    []
  )
  return value
}

export function useWslPaint(paint: (s: WslLive) => void): void {
  const paintRef = useRef(paint)
  paintRef.current = paint
  useLayoutEffect(() => paintRef.current(state))
  useEffect(() => onWslLive((s) => paintRef.current(s)), [])
}

export function useWslLive(): WslLive {
  const [s, setS] = useState(state)
  useEffect(() => {
    subs.add(setS)
    fullSubs++
    if (fullSubs === 1) askFull()
    setS(state)
    void loop()
    return () => {
      fullSubs--
      subs.delete(setS)
    }
  }, [])
  return s
}

export function withLive(data: OverviewData, live: WslLive): OverviewData {
  const s = live.samples[live.samples.length - 1]
  if (!s) return data
  const gpu = s.gpus[0] ?? null
  const stats: BoxStats = {
    at: new Date(s.receivedAt).toISOString(),
    cpu: s.cpu / 100,
    ram: s.ram[0] / Math.max(1, s.ram[1]),
    gpu: gpu ? gpu.util / 100 : null,
    gpuTemp: gpu ? gpu.temp : null,
    diskRead: s.io[0],
    diskWrite: s.io[1],
    netIn: s.net[0],
    netOut: s.net[1],
    flows: data.stats?.flows
  }
  const f = data.flow
  const flow =
    f.state === 'ok' && f.box
      ? {
          ...f,
          box: {
            ...f.box,
            cores: s.cores.length || f.box.cores,
            load: s.load[0],
            mem: s.ram[1],
            memFree: s.ram[1] - s.ram[0],
            disk: s.disk[1] || f.box.disk,
            diskFree: s.disk[1] ? s.disk[1] - s.disk[0] : f.box.diskFree,
            gpu: gpu && f.box.gpu ? { ...f.box.gpu, mem: gpu.vram[1], memUsed: gpu.vram[0], util: gpu.util, temp: gpu.temp } : f.box.gpu
          }
        }
      : f
  return { ...data, stats, flow }
}

const KB = 1024

export function bytes(n: number): string {
  if (n >= KB ** 4) return `${(n / KB ** 4).toFixed(2)} TB`
  if (n >= KB ** 3) return `${(n / KB ** 3).toFixed(1)} GB`
  if (n >= KB ** 2) return `${Math.round(n / KB ** 2)} MB`
  return `${Math.round(n / KB)} KB`
}

export function rate(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB/s`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB/s`
  if (n >= 1e3) return `${Math.round(n / 1e3)} KB/s`
  return `${Math.round(n)} B/s`
}
