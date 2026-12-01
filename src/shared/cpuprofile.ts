export interface CallFrame {
  functionName: string
  url: string
  lineNumber: number
  columnNumber: number
  scriptId?: string
}

export interface ProfileNode {
  id: number
  callFrame: CallFrame
  hitCount?: number
  children?: number[]
  positionTicks?: unknown
}

export interface CpuProfile {
  nodes: ProfileNode[]
  startTime: number
  endTime: number
  samples?: number[]
  timeDeltas?: number[]
}

function sampleTimes(p: CpuProfile): number[] {
  const out: number[] = []
  let t = p.startTime
  for (const d of p.timeDeltas ?? []) out.push((t += d))
  return out
}

export function joinProfiles(parts: CpuProfile[], fromUs = -Infinity): CpuProfile | null {
  const nodes: ProfileNode[] = []
  const samples: number[] = []
  const times: number[] = []
  let id = 0
  for (const p of parts) {
    const remap = new Map<number, number>()
    for (const n of p.nodes) remap.set(n.id, ++id)
    for (const n of p.nodes) nodes.push({ id: remap.get(n.id)!, callFrame: n.callFrame, hitCount: 0, children: (n.children ?? []).map((c) => remap.get(c)!) })
    const ts = sampleTimes(p)
    ;(p.samples ?? []).forEach((s, i) => {
      if (ts[i] < fromUs) return
      samples.push(remap.get(s)!)
      times.push(ts[i])
    })
  }
  if (!times.length) return null
  const parent = new Map<number, number>()
  for (const n of nodes) for (const c of n.children!) parent.set(c, n.id)
  const keep = new Set<number>()
  const hits = new Map<number, number>()
  for (const s of samples) {
    hits.set(s, (hits.get(s) ?? 0) + 1)
    for (let n: number | undefined = s; n !== undefined && !keep.has(n); n = parent.get(n)) keep.add(n)
  }
  const kept = nodes.filter((n) => keep.has(n.id)).map((n) => ({ ...n, hitCount: hits.get(n.id) ?? 0, children: n.children!.filter((c) => keep.has(c)) }))
  const start = Math.min(times[0], Math.max(fromUs, parts.find((p) => p.endTime >= times[0])?.startTime ?? times[0]))
  const deltas = times.map((t, i) => Math.max(0, Math.round(t - (i ? times[i - 1] : start))))
  return { nodes: kept, startTime: Math.round(start), endTime: Math.round(Math.max(times[times.length - 1], ...parts.map((p) => p.endTime))), samples, timeDeltas: deltas }
}

export interface FunctionTime {
  name: string
  at: string
  selfMs: number
  pct: number
}

const shortUrl = (url: string): string =>
  url
    .replace(/^[a-z-]+:\/\/[^/]*/i, '')
    .replace(/\?.*$/, '')
    .replace(/^.*\/node_modules\/\.vite\/(?:[^/]+\/)?deps\//, 'deps/')
    .replace(/^.*\/node_modules\//, 'node_modules/')
    .replace(/^\/@fs\/.*?\/(src\/(?:shared|renderer)\/)/, '$1')
    .replace(/^\/src\//, 'src/renderer/src/')
    .replace(/^.*\/out\//, 'out/')

export function topSelf(p: CpuProfile, n = 10): { top: FunctionTime[]; busyMs: number; spanMs: number } {
  const byNode = new Map(p.nodes.map((x) => [x.id, x]))
  const deltas = p.timeDeltas ?? []
  const self = new Map<string, { name: string; at: string; us: number }>()
  let busy = 0
  ;(p.samples ?? []).forEach((s, i) => {
    const us = deltas[i + 1] ?? deltas[i] ?? 0
    const f = byNode.get(s)?.callFrame
    if (!f || f.functionName === '(idle)') return
    busy += us
    const at = f.url ? `${shortUrl(f.url)}:${f.lineNumber + 1}` : ''
    const key = `${f.functionName}@${at}`
    const e = self.get(key) ?? { name: f.functionName || '(anonymous)', at, us: 0 }
    e.us += us
    self.set(key, e)
  })
  const top = [...self.values()]
    .sort((a, b) => b.us - a.us)
    .slice(0, n)
    .map((e) => ({ name: e.name, at: e.at, selfMs: Math.round(e.us / 1000), pct: busy ? Math.round((e.us / busy) * 1000) / 10 : 0 }))
  return { top, busyMs: Math.round(busy / 1000), spanMs: Math.round((p.endTime - p.startTime) / 1000) }
}
