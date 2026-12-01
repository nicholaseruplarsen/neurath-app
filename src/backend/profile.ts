import { Session } from 'node:inspector/promises'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { JOURNAL_DIR } from './journal'

interface Node {
  id: number
  callFrame: { functionName: string; url: string; lineNumber: number }
  children?: number[]
}
interface Profile {
  nodes: Node[]
  samples: number[]
  timeDeltas: number[]
}

export interface ProfileTop {
  file: string
  ms: number
  idleMs: number
  top: { fn: string; at: string; selfMs: number }[]
  inclusive: { fn: string; ms: number }[]
}

let running = false

export async function profile(seconds: number): Promise<ProfileTop> {
  if (running) throw new Error('a profile is running already')
  running = true
  const s = new Session()
  s.connect()
  try {
    await s.post('Profiler.enable')
    await s.post('Profiler.setSamplingInterval', { interval: 1000 })
    await s.post('Profiler.start')
    await new Promise((r) => setTimeout(r, Math.min(60, Math.max(1, seconds || 10)) * 1000))
    const { profile: p } = (await s.post('Profiler.stop')) as { profile: Profile }
    const dir = join(JOURNAL_DIR, 'profiles')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${Date.now()}.cpuprofile`)
    writeFileSync(file, JSON.stringify(p))
    for (const old of readdirSync(dir).filter((f) => f.endsWith('.cpuprofile')).sort().slice(0, -5)) rmSync(join(dir, old), { force: true })
    return { file, ...summarize(p) }
  } finally {
    s.disconnect()
    running = false
  }
}

function summarize(p: Profile): Omit<ProfileTop, 'file'> {
  const byId = new Map(p.nodes.map((n) => [n.id, n]))
  const self = new Map<number, number>()
  let ms = 0
  p.samples.forEach((id, i) => {
    const d = (p.timeDeltas[i] ?? 0) / 1000
    ms += d
    self.set(id, (self.get(id) ?? 0) + d)
  })
  const agg = new Map<string, { fn: string; at: string; selfMs: number }>()
  let idleMs = 0
  for (const [id, t] of self) {
    const n = byId.get(id)!
    const fn = n.callFrame.functionName || '(anonymous)'
    if (fn === '(idle)' || fn === '(program)') {
      if (fn === '(idle)') idleMs += t
      continue
    }
    const at = `${n.callFrame.url.replace(/^.*\/(src|out|node_modules)\//, '$1/')}:${n.callFrame.lineNumber + 1}`
    const key = `${fn} ${at}`
    const a = agg.get(key) ?? { fn, at, selfMs: 0 }
    a.selfMs += t
    agg.set(key, a)
  }
  const parent = new Map<number, number>()
  for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id)
  const total = new Map<string, number>()
  for (const [id, t] of self) {
    const seen = new Set<string>()
    for (let at: number | undefined = id; at !== undefined; at = parent.get(at)) {
      const fn = byId.get(at)!.callFrame.functionName
      if (fn && !seen.has(fn)) seen.add(fn)
    }
    if (seen.has('(idle)') || seen.has('(program)')) continue
    for (const fn of seen) total.set(fn, (total.get(fn) ?? 0) + t)
  }
  const top = [...agg.values()].sort((a, b) => b.selfMs - a.selfMs).slice(0, 40).map((a) => ({ ...a, selfMs: Math.round(a.selfMs) }))
  const inclusive = [...total].sort((a, b) => b[1] - a[1]).slice(0, 60).map(([fn, t]) => ({ fn, ms: Math.round(t) }))
  return { ms: Math.round(ms), idleMs: Math.round(idleMs), top, inclusive }
}
