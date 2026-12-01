import { usePolled } from './polled'
import type { TrackerCurves, TrackerMetric } from '../../../shared/tracker'

export const RUN_TAB_KEY = 'tracker.runTab'
export const RUN_FOLDED_KEY = 'tracker.runFolded'
export const RUN_METRIC_QUERY_KEY = 'tracker.metricQuery'

export const RUN_TABS = ['overview', 'metrics', 'config', 'logs', 'system', 'checkpoints'] as const
export type RunTab = (typeof RUN_TABS)[number]

export interface DashRun {
  id: string
  name: string
  status: string
  start: number | null
  end: number | null
  params: Record<string, string>
  tags: Record<string, string>
  metrics: TrackerMetric[]
}

export const toMs = (t: number | string | null | undefined): number | null => {
  if (t === null || t === undefined || t === '') return null
  if (typeof t === 'number') return t < 1e12 ? t * 1000 : t
  const d = Date.parse(t)
  return Number.isNaN(d) ? null : d
}

export const isRunning = (status: string) => /^(running|scheduled|started|active)$/i.test(status)

export function clock(ms: number | null): string {
  if (ms === null || ms < 0) return '—'
  const s = Math.floor(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return h ? `${h}h ${m}m ${sec}s` : m ? `${m}m ${sec}s` : `${sec}s`
}

export function since(t: number | null, now: number): string {
  if (t === null) return '—'
  const s = Math.max(0, (now - t) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86_400)} d ago`
}

export const count = (n: number) => n.toLocaleString('en-US')

const pick = (r: DashRun, names: RegExp): { key: string; value: string } | null => {
  for (const [src, map] of [['tag', r.tags], ['param', r.params]] as const)
    for (const [k, v] of Object.entries(map)) if (names.test(k.split(/[./]/).pop() ?? k) && v !== '') return { key: `${src} ${k}`, value: v }
  return null
}

export function fieldsOf(r: DashRun) {
  const gpus = pick(r, /^(num_gpus|n_gpus|gpus|gpu_count|world_size)$/i)
  const gpu = pick(r, /^(gpu|gpu_type|gpu_name|accelerator|device)$/i)
  const machine = r.tags['rs.machine'] ?? null
  const compute = [gpus ? `${gpus.value} GPU${gpus.value === '1' ? '' : 's'}` : null, gpu?.value ?? null, machine].filter(Boolean).join(', ')
  return {
    type: pick(r, /^(kind|type|run_type|algo|algorithm)$/i),
    compute: compute ? { key: [gpus?.key, gpu?.key, machine ? 'tag rs.machine' : null].filter(Boolean).join(', '), value: compute } : null,
    model: pick(r, /^(model|model_name|model_id|base_model|policy)$/i),
    env: pick(r, /^(env|env_name|env_id|environment|game|task|dataset)$/i),
    total: totalSteps(r)
  }
}

export function totalSteps(r: DashRun): { key: string; value: number } | null {
  const hit = pick(r, /^(total_steps|max_steps|num_steps|train_steps|training_steps|n_steps|max_iters|num_iterations|iterations|total_iters|steps)$/i)
  const v = hit ? Number(hit.value) : NaN
  return hit && Number.isFinite(v) && v > 0 ? { key: hit.key, value: v } : null
}

const SYSTEM = /^(system|sys|gpu|hw)[/.]/i

export function groupsOf(metrics: TrackerMetric[]) {
  const curves = metrics.filter((m) => m.points > 1)
  const groups = new Map<string, string[]>()
  const system: string[] = []
  for (const m of curves) {
    if (SYSTEM.test(m.key)) {
      system.push(m.key)
      continue
    }
    const i = m.key.search(/[/]/)
    const g = i > 0 ? m.key.slice(0, i) : 'other'
    groups.set(g, [...(groups.get(g) ?? []), m.key])
  }
  const order = (g: string) => (g === 'train' ? 0 : g === 'eval' ? 1 : g === 'other' ? 3 : 2)
  return {
    groups: [...groups].sort(([a], [b]) => order(a) - order(b) || a.localeCompare(b)),
    system,
    stats: metrics.filter((m) => m.points <= 1),
    lastStep: curves.reduce((x, m) => (SYSTEM.test(m.key) ? x : Math.max(x, m.step)), 0)
  }
}

export const LOG_QUERY_KEY = 'tracker.logQuery'

const SYS_WHAT: [string, string][] = [
  ['util_pct', 'utilisation %'],
  ['mem_gb', 'memory GB'],
  ['mem_pct', 'memory %'],
  ['run_mem_gb', 'memory this run holds GB'],
  ['power_w', 'power W'],
  ['temp_c', 'temperature °C'],
  ['cpu_pct', 'CPU %'],
  ['ram_gb', 'RAM GB'],
  ['ram_pct', 'RAM %']
]

const sysParts = (k: string) => {
  const p = k.split('/')
  return p.length >= 3 ? { group: p[1], what: p.slice(2).join('/') } : { group: 'other', what: p.slice(1).join('/') || k }
}

export function systemLabel(k: string): string {
  const { group, what } = sysParts(k)
  if (group === 'proc' && what === 'cpu_pct') return 'CPU % (100 = one core)'
  return SYS_WHAT.find(([w]) => w === what)?.[1] ?? what
}

export function systemGroupLabel(g: string): string {
  const gpu = g.match(/^gpu(\d+)$/)
  if (gpu) return `GPU ${gpu[1]}`
  return g === 'proc' ? 'This run’s processes' : g === 'host' ? 'Machine' : g === 'other' ? 'Other' : g
}

export function systemGroups(keys: string[]): [string, string[]][] {
  const by = new Map<string, string[]>()
  for (const k of keys) {
    const g = sysParts(k).group
    by.set(g, [...(by.get(g) ?? []), k])
  }
  const rank = (g: string) => (g.startsWith('gpu') ? 0 : g === 'proc' ? 1 : g === 'host' ? 2 : 3)
  const what = (k: string) => {
    const i = SYS_WHAT.findIndex(([w]) => w === sysParts(k).what)
    return i < 0 ? SYS_WHAT.length : i
  }
  return [...by]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b, undefined, { numeric: true }))
    .map(([g, ks]) => [g, ks.sort((a, b) => what(a) - what(b) || a.localeCompare(b))])
}

export function elapsedLabel(s: number): string {
  if (!Number.isFinite(s)) return ''
  if (s < 120) return `${Math.round(s)}s`
  if (s < 3600) return `${Math.round(s / 60)}m`
  const h = Math.floor(s / 3600)
  return `${h}h ${String(Math.round((s % 3600) / 60)).padStart(2, '0')}m`
}

export const label = (g: string) => (g === 'other' ? 'Other' : g.charAt(0).toUpperCase() + g.slice(1))

export const shortKey = (k: string) => k.replace(/^[^/]+\//, '')

export function valueAt(step: number[], value: (number | null)[], at: number): { step: number; value: number | null } | null {
  let lo = 0
  let hi = step.length - 1
  if (hi < 0) return null
  if (at >= step[hi]) return { step: step[hi], value: value[hi] }
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (step[mid] <= at) lo = mid
    else hi = mid - 1
  }
  return step[lo] <= at ? { step: step[lo], value: value[lo] } : null
}

export const CHECKPOINT = /(ckpt|checkpoint)|\.(pt|pth|safetensors|ckpt|bin|npz|pkl)$/i
export const LOGFILE = /\.(log|out|err)$|(^|\/)(stdout|stderr|logs?)(\/|\.|$)/i

export function useRunCurves(id: string | null, keys: string[], live: boolean, paused: boolean) {
  return usePolled<TrackerCurves | null>(
    `tracker.curves:${id}:${keys.join('|')}`,
    () => (id && keys.length ? window.neurath.call<TrackerCurves>('tracker.curves', [id], keys) : Promise.resolve({})),
    paused ? 3_600_000 : live ? 5_000 : 60_000
  )
}

export function exportCsv(name: string, curves: Record<string, { step: number[]; value: (number | null)[] }>): void {
  const rows = ['metric,step,value']
  for (const [k, s] of Object.entries(curves)) for (let i = 0; i < s.step.length; i++) rows.push(`"${k.replace(/"/g, '""')}",${s.step[i]},${s.value[i] ?? ''}`)
  const url = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${name.replace(/[^\w.-]+/g, '_') || 'run'}-metrics.csv`
  a.click()
  URL.revokeObjectURL(url)
}
