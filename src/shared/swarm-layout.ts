import type { SwarmAgent, SwarmState } from './companies'

export interface SwarmDot {
  id: string
  kind: 'lead' | 'hub' | 'agent'
  x: number
  y: number
  parent: string | null
  state: SwarmState
  agent?: SwarmAgent
  role?: string
  count?: number
}

export interface SwarmLink {
  id: string
  from: string
  to: string
  d: string
  state: SwarmState
}

export interface SwarmLayout {
  dots: SwarmDot[]
  links: SwarmLink[]
  w: number
  h: number
}

const HUB_RING = 104
const GAP = 84
const AGENT_SPACE = 58
const HUB_SPACE = 76
const PAD = 84
const TAU = Math.PI * 2

interface T {
  id: string
  kind: SwarmDot['kind']
  agent?: SwarmAgent
  role?: string
  kids: T[]
  depth: number
  weight: number
  state: SwarmState
}

const RANK: SwarmState[] = ['needs_you', 'failed', 'working', 'waiting', 'idle', 'done']
const busiest = (s: SwarmState[]): SwarmState => RANK.find((r) => s.includes(r)) ?? 'idle'

function build(a: SwarmAgent, depth: number, kids: Map<string, SwarmAgent[]>, seen: Set<string>): T {
  seen.add(a.id)
  const roles = new Map<string, SwarmAgent[]>()
  for (const c of kids.get(a.id) ?? []) {
    if (seen.has(c.id)) continue
    const r = c.role ?? 'Agent'
    roles.set(r, [...(roles.get(r) ?? []), c])
  }
  const hubs = [...roles]
    .sort((x, y) => y[1].length - x[1].length || x[0].localeCompare(y[0]))
    .map(([role, list]): T => {
      const members = list.sort((x, y) => x.name.localeCompare(y.name) || x.id.localeCompare(y.id)).map((m) => build(m, depth + 2, kids, seen))
      return { id: `hub:${a.id}:${role}`, kind: 'hub', role, kids: members, depth: depth + 1, weight: members.reduce((s, m) => s + m.weight, 0), state: busiest(members.map((m) => m.state)) }
    })
  return { id: a.id, kind: depth === 0 ? 'lead' : 'agent', agent: a, kids: hubs, depth, weight: Math.max(1, hubs.reduce((s, h) => s + h.weight, 0)), state: a.state }
}

export function layoutSwarm(agents: SwarmAgent[]): SwarmLayout | null {
  const lead = agents.find((a) => !a.parent)
  if (!lead) return null
  const kids = new Map<string, SwarmAgent[]>()
  for (const a of agents) if (a.parent) kids.set(a.parent, [...(kids.get(a.parent) ?? []), a])
  const root = build(lead, 0, kids, new Set())
  const all: T[] = []
  const walk = (t: T) => {
    all.push(t)
    t.kids.forEach(walk)
  }
  walk(root)
  const deepest = Math.max(...all.map((t) => t.depth))
  const unit = TAU / root.weight
  const R: number[] = [0]
  for (let d = 1; d <= deepest; d++) {
    const ring = all.filter((t) => t.depth === d)
    const minW = Math.min(...ring.map((t) => t.weight).filter((w) => w > 0), root.weight)
    const space = d % 2 ? HUB_SPACE : AGENT_SPACE
    const fit = space / (unit * Math.max(1, minW))
    R[d] = Math.max(d === 1 ? HUB_RING : R[d - 1] + GAP, d === 1 ? 0 : fit, d === 1 ? (ring.length * HUB_SPACE) / TAU : 0)
  }
  const pos = new Map<string, { th: number; r: number }>()
  const place = (t: T, a0: number, a1: number) => {
    pos.set(t.id, { th: (a0 + a1) / 2, r: R[t.depth] })
    let at = a0
    const total = t.kids.reduce((s, k) => s + Math.max(k.weight, 0), 0) || 1
    for (const k of t.kids) {
      const span = ((a1 - a0) * Math.max(k.weight, 0)) / total
      place(k, at, at + span)
      at += span
    }
  }
  const single = root.kids.length === 1
  place(root, single ? -Math.PI / 2 - Math.PI * 0.6 : -Math.PI / 2, single ? -Math.PI / 2 + Math.PI * 0.6 : -Math.PI / 2 + TAU)
  const xy = (th: number, r: number) => ({ x: Math.cos(th) * r, y: Math.sin(th) * r })
  const pts = all.map((t) => xy(pos.get(t.id)!.th, pos.get(t.id)!.r))
  const minX = Math.min(...pts.map((p) => p.x)) - PAD
  const minY = Math.min(...pts.map((p) => p.y)) - PAD
  const maxX = Math.max(...pts.map((p) => p.x)) + PAD
  const maxY = Math.max(...pts.map((p) => p.y)) + PAD
  const at = (th: number, r: number) => {
    const p = xy(th, r)
    return { x: Math.round(p.x - minX), y: Math.round(p.y - minY) }
  }
  const parentOf = new Map<string, string>()
  for (const t of all) for (const k of t.kids) parentOf.set(k.id, t.id)
  const dots: SwarmDot[] = all.map((t) => {
    const p = pos.get(t.id)!
    const { x, y } = at(p.th, p.r)
    return { id: t.id, kind: t.kind, x, y, parent: parentOf.get(t.id) ?? null, state: t.state, ...(t.agent ? { agent: t.agent } : {}), ...(t.role ? { role: t.role, count: t.kids.length } : {}) }
  })
  const links: SwarmLink[] = all.flatMap((t) =>
    t.kids.map((k) => {
      const a = pos.get(t.id)!
      const b = pos.get(k.id)!
      const m = (a.r + b.r) / 2
      const p0 = at(a.th, a.r)
      const c1 = at(t.depth === 0 ? b.th : a.th, m)
      const c2 = at(b.th, m)
      const p1 = at(b.th, b.r)
      return { id: `${t.id}>${k.id}`, from: t.id, to: k.id, d: `M${p0.x},${p0.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${p1.x},${p1.y}`, state: k.state }
    })
  )
  return { dots, links, w: Math.round(maxX - minX), h: Math.round(maxY - minY) }
}
