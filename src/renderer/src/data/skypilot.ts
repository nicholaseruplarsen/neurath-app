import type { R2Volumes } from '../../../shared/skypilot'
import type { BoxMetrics, BoxSample, SkyActionResult, SkyCluster, SkyInfra, SkyJob, SkyLaunch, SkyView, SkyVolume } from '../../../shared/skypilot'
import { usePolled, type Polled } from './polled'

export type { BoxMetrics, BoxSample, SkyActionResult, SkyCluster, SkyInfra, SkyJob, SkyLaunch, SkyView, SkyVolume }

export const SKY_EVERY_MS = 30_000

export function useSkyPilot(): Polled<SkyView | null> & { updating: boolean } {
  const live = usePolled('skypilot.view', () => window.neurath.call<SkyView | null>('skypilot.view'), SKY_EVERY_MS)
  const kept = usePolled('skypilot.last', () => window.neurath.call<SkyView | null>('skypilot.last'), 24 * 3600_000)
  const value = live.value ?? kept.value
  return { ...live, value, updating: live.value === null && value !== null && !live.error }
}

export function useR2Volumes(): Polled<R2Volumes | null> {
  return usePolled('r2.volumes', () => window.neurath.call<R2Volumes | null>('r2.volumes'), 60_000)
}

export const r2VolumesRefresh = (): Promise<unknown> => window.neurath.call<R2Volumes | null>('r2.volumes', true)

export const skyStartServer = (): Promise<SkyActionResult> => window.neurath.call<SkyActionResult>('skypilot.startServer')

export const isLive = (j: SkyJob): boolean => !/^(SUCCEEDED|CANCELLED|FAILED)/.test(j.status)

export function skyTone(status: string): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === 'UP' || status === 'RUNNING' || status === 'SUCCEEDED') return 'success'
  if (status.startsWith('FAILED')) return 'danger'
  if (/^(INIT|PENDING|SUBMITTED|STARTING|RECOVERING|CANCELLING|WINDING_DOWN)$/.test(status)) return 'warning'
  return 'neutral'
}

export function skySummary(clusters: SkyCluster[], jobs: SkyJob[]): string {
  const up = clusters.filter((c) => c.status === 'UP').length
  const live = jobs.filter(isLive).length
  const s = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
  if (!clusters.length && !jobs.length) return 'Nothing launched'
  return `${s(up, 'cluster')} up of ${clusters.length} · ${s(live, 'job')} under way of ${jobs.length}`
}

export function span(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
  return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`
}

export const sinceIso = (iso: string, now = Date.now()): string => span((now - Date.parse(iso)) / 1000)

export const SKY_SETUP = `pip install "skypilot[runpod,vast]"

# RunPod: an API key from its Settings page
pip install "runpod>=1.6.1" && runpod config

# vast.ai: the key the GPU value board already reads
mkdir -p ~/.config/vastai && echo "<key>" > ~/.config/vastai/vast_api_key

sky check runpod vast`

export type SkySection = 'overview' | 'devspaces' | 'jobs' | 'endpoints' | 'sandboxes' | 'infra' | 'quota' | 'volumes' | 'team'

const PLATFORM_ONLY = 'Part of the paid SkyPilot Platform, not of the open-source SkyPilot installed here'

export const SKY_NAV: { group: string | null; items: { id: SkySection; label: string; icon: 'overview' | 'terminal' | 'flask' | 'external' | 'file' | 'chip' | 'sliders' | 'folder' | 'agents'; off?: string }[] }[] = [
  { group: null, items: [{ id: 'overview', label: 'Overview', icon: 'overview' }] },
  {
    group: 'Workloads',
    items: [
      { id: 'devspaces', label: 'Devspaces', icon: 'terminal' },
      { id: 'jobs', label: 'Jobs', icon: 'flask' },
      { id: 'endpoints', label: 'Endpoints', icon: 'external', off: 'sky serve status has no JSON output to read yet' },
      { id: 'sandboxes', label: 'Sandboxes', icon: 'file', off: PLATFORM_ONLY }
    ]
  },
  {
    group: 'Manage',
    items: [
      { id: 'infra', label: 'Infra', icon: 'chip' },
      { id: 'quota', label: 'Quota', icon: 'sliders', off: PLATFORM_ONLY },
      { id: 'volumes', label: 'Volumes', icon: 'folder' },
      { id: 'team', label: 'Team', icon: 'agents', off: PLATFORM_ONLY }
    ]
  }
]

export function clusterShape(c: SkyCluster): string {
  const acc = c.accelerators?.replace(/[{}' ]/g, '')
  if (acc) {
    const [name, count] = acc.split(':')
    return `${count || 1}× ${name}`
  }
  const cpu = c.cpus?.replace(/\+$/, '')
  const mem = c.memory?.replace(/\+$/, '')
  if (cpu || mem) return [cpu && `${cpu} CPU`, mem && `${mem} GB`].filter(Boolean).join(' · ')
  return c.resources ?? 'Unknown shape'
}

export const skyCall = (method: 'skypilot.launch' | 'skypilot.launchJob', spec: SkyLaunch): Promise<SkyActionResult> => window.neurath.call<SkyActionResult>(method, spec)
export const skyDown = (name: string): Promise<SkyActionResult> => window.neurath.call<SkyActionResult>('skypilot.down', name)
export const skyCancel = (id: number): Promise<SkyActionResult> => window.neurath.call<SkyActionResult>('skypilot.cancelJob', id)

export const RUNPOD_SETUP = '~/.local/share/uv/tools/skypilot/bin/runpod config && sky check runpod'

export function useBoxMetrics(): Polled<BoxMetrics> {
  return usePolled('skypilot.boxes', () => window.neurath.call<BoxMetrics>('skypilot.boxes'), 15_000)
}

export const BOX_WINDOW_MS = 60 * 60_000

export interface BoxSeries {
  label: string
  points: { t: number; v: number | null }[]
  now: string
  range: string
}

const pct = (a: number | null, b: number | null): number | null => (a === null || b === null || b <= 0 ? null : Math.min(100, (100 * a) / b))
const fmt = (v: number) => `${Math.round(v)}%`

function series(label: string, samples: BoxSample[], value: (s: BoxSample) => number | null, now: (s: BoxSample) => string): BoxSeries {
  const points = samples.map((s) => ({ t: s.t, v: value(s) }))
  const vs = points.map((p) => p.v).filter((v): v is number => v !== null)
  const last = samples[samples.length - 1]
  const range = vs.length ? `last hour: min ${Math.round(Math.min(...vs))}%, mean ${Math.round(vs.reduce((a, b) => a + b, 0) / vs.length)}%, max ${Math.round(Math.max(...vs))}%` : 'no samples yet'
  return { label, points, now: last && value(last) !== null ? now(last) : '–', range }
}

export function boxSeries(samples: BoxSample[]): BoxSeries[] {
  const rows = [
    series('CPU', samples, (s) => s.cpu, (s) => fmt(s.cpu!)),
    series('RAM', samples, (s) => pct(s.ramUsedGb, s.ramTotalGb), (s) => `${s.ramUsedGb!.toFixed(1)} / ${Math.round(s.ramTotalGb!)} GB`)
  ]
  if (samples.some((s) => s.gpus > 0)) {
    rows.push(
      series('GPU', samples, (s) => s.gpu, (s) => fmt(s.gpu!)),
      series('VRAM', samples, (s) => pct(s.vramUsedGb, s.vramTotalGb), (s) => `${s.vramUsedGb!.toFixed(1)} / ${Math.round(s.vramTotalGb!)} GB`),
      series('Power', samples, (s) => pct(s.powerW, s.powerLimitW), (s) => `${Math.round(s.powerW!)} / ${Math.round(s.powerLimitW ?? 0)} W`)
    )
  }
  return rows
}

export function sparkPath(points: { t: number; v: number | null }[], now: number, w: number, h: number): string {
  let d = ''
  let prev: number | null = null
  for (const p of points) {
    const x = ((p.t - (now - BOX_WINDOW_MS)) / BOX_WINDOW_MS) * w
    if (x < 0 || p.v === null) {
      prev = null
      continue
    }
    const y = h - (Math.max(0, Math.min(100, p.v)) / 100) * (h - 1) - 0.5
    d += `${prev === null || p.t - prev > 45_000 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
    prev = p.t
  }
  return d
}
