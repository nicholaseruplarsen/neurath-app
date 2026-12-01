import type { DiagramNode } from './diagram'

export interface OrgBox {
  x: number
  y: number
  w: number
  h: number
}

export interface OrgGroup {
  id: string
  x: number
  y: number
  w: number
  h: number
  cols: number
  members: DiagramNode[]
}

export interface OrgLayout {
  boxes: Map<string, OrgBox>
  edges: { id: string; d: string; dashed?: boolean }[]
  groups: OrgGroup[]
  lane: { frame: OrgBox; label: { x: number; y: number }; link: string } | null
  w: number
  h: number
}

export let ORG_W = 112
const LEAD_ORDER = ['Seer', 'Lab', 'Venture', 'Platform', 'Scholar', 'Compute', 'Harness']
const isExecutive = (n: DiagramNode) => n.kind !== 'jarvis' && n.kind !== 'you' && /^C[A-Z]O$/.test(n.role ?? '')
const ORG_W_MIN = 96
const ORG_W_MAX = 200
let measure: CanvasRenderingContext2D | null = null

function boxWidth(people: DiagramNode[]): number {
  measure ??= document.createElement('canvas').getContext('2d')
  if (!measure) return 112
  const ctx = measure
  const family = getComputedStyle(document.body).fontFamily || 'system-ui'
  const lines = people.map((n) => {
    ctx.font = `500 12.5px ${family}`
    const name = ctx.measureText(n.name).width
    const role = fallbackRole(n) ?? ''
    ctx.font = `600 10.5px ${family}`
    const roleW = ctx.measureText(role).width + role.length * 10.5 * 0.04
    ctx.font = `400 10.5px ${family}`
    const watch = n.kind === 'judge' ? 6 + ctx.measureText('watching').width : 0
    return Math.max(name, roleW + watch)
  })
  const longest = Math.max(0, ...lines)
  return Math.ceil(Math.min(ORG_W_MAX, Math.max(ORG_W_MIN, 8 + 26 + 9 + longest + 14)))
}
export const ORG_H = 46
const GAP_X = 18
const GAP_Y = 44
const STACK_GAP = 8
const STACK_IN = 22
const STACK_ROWS = 8
const PAD = 24
const TOP = 48
const LANE_GAP = 56
const LANE_TOP = 26
export const ICON = 24
export const ICON_GAP = 8
export const ICON_COLS = 4
const TASK_ROLES = new Set(['SWE', 'RS', 'Ops', 'SRE'])

interface Block {
  w: number
  h: number
  top: number
  centered?: boolean
  foreign?: boolean
  place: (x: number, y: number, out: OrgLayout) => void
}

const byId = new Map<string, DiagramNode>()
export type OrgTier = 'executive' | 'orchestrator' | 'lead' | 'agent' | 'judge'
const isLeadKind = (n: DiagramNode) => (n.kind === 'orchestrator' || n.kind === 'chat') && ((n.scope === 'research' && n.role === 'CRO') || !/^C[A-Z]O$/.test(n.role ?? ''))

function tierIn(n: DiagramNode, find: (id: string) => DiagramNode | undefined): OrgTier {
  if (n.kind === 'judge') return 'judge'
  if (n.kind === 'task') return 'agent'
  if (n.kind === 'you' || n.kind === 'jarvis' || !isLeadKind(n)) return 'executive'
  const p = n.parent ? find(n.parent) : undefined
  return p && isLeadKind(p) ? 'lead' : 'orchestrator'
}

export const orgTier = (n: DiagramNode): OrgTier => tierIn(n, (id) => byId.get(id))

export function tierRoles(nodes: DiagramNode[]): Map<string, string> {
  const ids = new Map(nodes.map((n) => [n.id, n]))
  const out = new Map<string, string>()
  for (const n of nodes) {
    const t = tierIn(n, (id) => ids.get(id))
    if (t !== 'orchestrator' && t !== 'lead' && t !== 'judge') continue
    const role = roleFor(n, t)
    if (!role) continue
    out.set(n.id, role)
    if (t === 'judge') out.set(`judge:${n.name.toLowerCase()}`, role)
  }
  return out
}

export function fallbackRole(n: DiagramNode): string | null {
  return roleFor(n, orgTier(n))
}

function roleFor(n: DiagramNode, t: OrgTier): string | null {
  if (t === 'orchestrator') return 'Orchestrator'
  if (t === 'lead') return n.doing?.endsWith(' research lead') ? n.doing : 'Lead'
  if (n.role) return n.role
  return n.kind === 'you' ? 'CEO' : n.kind === 'jarvis' ? 'COO' : n.kind === 'judge' ? 'Judge' : null
}

export function orgPeople(all: DiagramNode[]): DiagramNode[] {
  byId.clear()
  for (const n of all) byId.set(n.id, n)
  const live = all.filter((n) => n.state !== 'done' || n.open)
  const key = (n: DiagramNode) => `${n.parent}|${n.name.toLowerCase()}`
  const best = new Map<string, DiagramNode>()
  for (const n of live) {
    if (n.kind !== 'task') continue
    const had = best.get(key(n))
    if (!had || (n.at ?? '') > (had.at ?? '')) best.set(key(n), n)
  }
  return live.filter((n) => n.kind !== 'task' || best.get(key(n)) === n)
}

export const isTaskAgent = (n: DiagramNode): boolean => n.kind === 'task' && TASK_ROLES.has(fallbackRole(n) ?? 'SWE')

export function layoutOrg(nodes: DiagramNode[], viewW: number, viewH: number): OrgLayout {
  const all = orgPeople(nodes)
  ORG_W = boxWidth(all.filter((n) => !isTaskAgent(n)))
  const fit = (l: OrgLayout) => Math.min(1, viewW / Math.max(1, l.w), Math.max(1, viewH - 40) / Math.max(1, l.h))
  return [500, 700, 900, 1200, 1600, 2200, 3200].map((m) => layoutAt(all, m)).reduce((best, l) => (fit(l) > fit(best) + 0.01 ? l : best))
}

function layoutAt(all: DiagramNode[], maxRow: number): OrgLayout {
  const out: OrgLayout = { boxes: new Map(), edges: [], groups: [], lane: null, w: 0, h: 0 }
  const root = all.find((n) => n.id === 'you')
  if (!root) return out
  const ids = new Set(all.map((n) => n.id))
  const kids = new Map<string, DiagramNode[]>()
  for (const n of all) {
    if (!n.parent || !ids.has(n.parent)) continue
    kids.set(n.parent, [...(kids.get(n.parent) ?? []), n])
  }
  const judges = all.filter((n) => n.kind === 'judge')
  const judged = new Set(judges.flatMap((j) => under(j.id, kids)))
  const jarvisNode = all.find((n) => n.kind === 'jarvis')
  const execs = jarvisNode ? (kids.get(jarvisNode.id) ?? []).filter(isExecutive) : []
  const tree = (id: string) => (kids.get(id) ?? []).filter((k) => !judged.has(k.id) && !execs.includes(k))

  const block = (n: DiagramNode): Block => {
    const list = tree(n.id)
    if (!list.length && !(n.kind === 'jarvis' && execs.length)) return { w: ORG_W, h: ORG_H, top: ORG_W / 2, place: (x, y, o) => o.boxes.set(n.id, { x, y, w: ORG_W, h: ORG_H }) }
    const isBranch = (k: DiagramNode) => !!tree(k.id).length || (n.kind === 'jarvis' && k.kind !== 'task')
    const leaves = list.filter((k) => !isBranch(k))
    const branches = list.filter(isBranch).sort((a, b) => LEAD_ORDER.indexOf(a.name) - LEAD_ORDER.indexOf(b.name))
    const people = leaves.filter(isTaskAgent)
    const boxed = leaves.filter((k) => !isTaskAgent(k))
    const parts: Block[] = []
    if (boxed.length) parts.push(stack(n.id, boxed))
    if (people.length) parts.push(icons(n.id, people))
    const lent = n.kind === 'jarvis' ? execs.flatMap((e) => tree(e.id)) : []
    const ordered = [...branches, ...lent].sort((a, b) => LEAD_ORDER.indexOf(a.name) - LEAD_ORDER.indexOf(b.name))
    parts.push(...ordered.map((b) => (lent.includes(b) ? { ...block(b), foreign: true } : block(b))))
    if (parts.length === 1 && leaves.length) return under1(n, parts[0])
    return row(n, parts)
  }

  const stack = (parent: string, leaves: DiagramNode[]): Block => {
    const cols = Math.ceil(leaves.length / STACK_ROWS)
    const rows = Math.ceil(leaves.length / cols)
    const w = STACK_IN + cols * ORG_W + (cols - 1) * GAP_X
    const h = rows * ORG_H + (rows - 1) * STACK_GAP
    return {
      w,
      h,
      top: STACK_IN / 2,
      place: (x, y, o) => {
        const spine = x + STACK_IN / 2
        leaves.forEach((l, i) => {
          const c = Math.floor(i / rows)
          const r = i % rows
          const bx = x + STACK_IN + c * (ORG_W + GAP_X)
          const by = y + r * (ORG_H + STACK_GAP)
          o.boxes.set(l.id, { x: bx, y: by, w: ORG_W, h: ORG_H })
          const cy = by + ORG_H / 2
          const sx = c === 0 ? spine : bx - GAP_X / 2
          o.edges.push({ id: `${parent}>${l.id}`, d: c === 0 ? `M${sx},${y - 1} V${cy - 6} Q${sx},${cy} ${sx + 6},${cy} H${bx}` : `M${spine},${y - 1} V${y - 8} H${sx} V${cy - 6} Q${sx},${cy} ${sx + 6},${cy} H${bx}` })
        })
      }
    }
  }

  const icons = (parent: string, members: DiagramNode[]): Block => {
    const cols = Math.min(ICON_COLS, members.length)
    const rows = Math.ceil(members.length / cols)
    const w = cols * ICON + (cols - 1) * ICON_GAP
    const h = rows * ICON + (rows - 1) * ICON_GAP
    return { w, h, top: w / 2, centered: true, place: (x, y, o) => o.groups.push({ id: parent, x, y, w, h, cols, members }) }
  }

  const under1 = (n: DiagramNode, part: Block): Block => {
    const w = Math.max(ORG_W, part.w)
    return {
      w,
      h: ORG_H + GAP_Y / 1.6 + part.h,
      top: part.centered ? w / 2 : ORG_W / 2,
      place: (x, y, o) => {
        const nx = part.centered ? x + (w - ORG_W) / 2 : x
        const gx = part.centered ? x + (w - part.w) / 2 : x
        o.boxes.set(n.id, { x: nx, y, w: ORG_W, h: ORG_H })
        part.place(gx, y + ORG_H + GAP_Y / 1.6, o)
        const px = gx + part.top
        o.edges.push({ id: `${n.id}>stack`, d: `M${px},${y + ORG_H} V${y + ORG_H + GAP_Y / 1.6 - (part.centered ? 8 : 0)}` })
      }
    }
  }

  const row = (n: DiagramNode, parts: Block[]): Block => {
    const lines: Block[][] = []
    let cur: Block[] = []
    let cw = 0
    for (const p of parts) {
      if (cur.length && cw + GAP_X + p.w > maxRow) {
        lines.push(cur)
        cur = []
        cw = 0
      }
      cw += (cur.length ? GAP_X : 0) + p.w
      cur.push(p)
    }
    lines.push(cur)
    const lineW = lines.map((l) => l.reduce((s, p) => s + p.w, 0) + (l.length - 1) * GAP_X)
    const lineH = lines.map((l) => Math.max(...l.map((p) => p.h)))
    const wrapped = lines.length > 1
    const inset = wrapped ? 20 : 0
    const inner = Math.max(...lineW)
    const w = Math.max(ORG_W, inner + inset)
    const h = ORG_H + lineH.reduce((s, lh) => s + GAP_Y + lh, 0)
    return {
      w,
      h,
      top: w / 2,
      place: (x, y, o) => {
        const nx = x + (w - ORG_W) / 2
        o.boxes.set(n.id, { x: nx, y, w: ORG_W, h: ORG_H })
        const px = nx + ORG_W / 2
        let ly = y + ORG_H + GAP_Y
        const trunk = x + inset / 2
        lines.forEach((l, li) => {
          let lx = x + inset + (wrapped ? 0 : (inner - lineW[li]) / 2)
          const bus = ly - GAP_Y / 2
          const tops: number[] = []
          for (const p of l) {
            p.place(lx, ly, o)
            tops.push(lx + p.top)
            lx += p.w + GAP_X
          }
          const own = tops.filter((_, i) => !l[i].foreign)
          const from = wrapped ? trunk : Math.min(px, ...own)
          const to = Math.max(li === 0 ? px : from, ...own)
          o.edges.push({ id: `${n.id}>bus${li}`, d: `M${from},${bus} H${to}` })
          l.forEach((p, i) => !p.foreign && o.edges.push({ id: `${n.id}>${li}:${tops[i]}`, d: `M${tops[i]},${bus} V${ly - (p.centered ? 8 : 0)}` }))
          ly += lineH[li] + GAP_Y
        })
        const firstBus = y + ORG_H + GAP_Y / 2
        o.edges.push({ id: `${n.id}>down`, d: `M${px},${y + ORG_H} V${firstBus}` })
        if (wrapped) {
          const lastBus = ly - lineH[lineH.length - 1] - GAP_Y - GAP_Y / 2
          o.edges.push({ id: `${n.id}>trunk`, d: `M${trunk},${firstBus} V${lastBus}` })
        }
      }
    }
  }

  const main = block(root)
  main.place(PAD, TOP, out)
  let w = PAD + main.w
  let h = TOP + main.h
  const jb = jarvisNode && out.boxes.get(jarvisNode.id)
  const right = execs.filter((e) => e.role === 'CTO')
  const left = execs.filter((e) => e.role !== 'CTO')
  if (jb)
    execs.forEach((e) => {
      const onRight = right.includes(e)
      const ex = onRight ? jb.x + ORG_W + 40 + (ORG_W + 40) * right.indexOf(e) : jb.x - (ORG_W + 40) * (left.indexOf(e) + 1)
      out.boxes.set(e.id, { x: ex, y: jb.y, w: ORG_W, h: ORG_H })
      w = Math.max(w, ex + ORG_W)
      const cy = jb.y + ORG_H / 2
      out.edges.push({ id: `${e.id}~peer`, d: onRight ? `M${jb.x + ORG_W},${cy} H${ex}` : `M${ex + ORG_W},${cy} H${jb.x}` })
      const cx = ex + ORG_W / 2
      const down = jb.y + ORG_H
      for (const k of tree(e.id)) {
        const b = out.boxes.get(k.id)
        if (b) out.edges.push({ id: `${e.id}>${k.id}`, d: `M${cx},${down} V${b.y - 14} H${b.x + b.w / 2} V${b.y}` })
      }
    })
  if (judges.length) {
    const lx = w + LANE_GAP
    let ly = TOP + LANE_TOP
    let lw = ORG_W
    for (const j of judges) {
      out.boxes.set(j.id, { x: lx, y: ly, w: ORG_W, h: ORG_H })
      const reports = under(j.id, kids).filter((id) => id !== j.id).map((id) => all.find((n) => n.id === id)!).filter(Boolean)
      ly += ORG_H
      if (reports.length) {
        const s = reports.every(isTaskAgent) ? icons(j.id, reports) : stack(j.id, reports)
        ly += STACK_GAP + 4
        s.place(lx, ly, out)
        out.edges.push({ id: `${j.id}>stack`, d: s.centered ? `M${lx + s.top},${ly - STACK_GAP - 4} V${ly - 4}` : `M${lx + s.top},${ly - STACK_GAP - 4} V${ly}` })
        lw = Math.max(lw, s.w)
        ly += s.h
      }
      ly += 14
    }
    const frame = { x: lx - 12, y: TOP - 4, w: lw + 24, h: ly - TOP - 6 }
    const you = out.boxes.get('you')!
    const cto = right[0] && out.boxes.get(right[0].id)
    if (cto) {
      const cy = cto.y + cto.h / 2
      const harness = all.find((n) => n.kind === 'orchestrator' && n.name === 'Harness')
      const hb = harness && out.boxes.get(harness.id)
      const hx = hb && hb.x + hb.w / 2
      const dropX = hb && hx !== undefined ? Math.min(frame.x - 12, Math.max(cto.x + cto.w + 12, hx)) : 0
      const drop = hb && hx !== undefined ? ` M${dropX},${cy} V${hb.y - 10} H${hx} V${hb.y}` : ''
      out.lane = { frame, label: { x: lx, y: TOP + 14 }, link: `M${frame.x},${cy} H${cto.x + cto.w}${drop}` }
    } else {
      const watched = [root, jarvisNode, all.find((n) => n.kind === 'orchestrator' && n.name === 'Harness')].flatMap((n) => (n && out.boxes.get(n.id)) || [])
      const forkY = you.y + ORG_H / 2
      const forkX = (you.x + ORG_W + frame.x) / 2
      const toSide = (b: OrgBox) => b.x + b.w < forkX && b.x + b.w > you.x
      const branches = watched.map((b) => (toSide(b) ? `M${forkX},${forkY} V${b.y + b.h / 2} H${b.x + b.w}` : `M${forkX},${forkY} V${b.y - 10} H${b.x + b.w - 20} V${b.y}`)).join(' ')
      out.lane = { frame, label: { x: lx, y: TOP + 14 }, link: `M${frame.x},${forkY} H${forkX} ${branches}` }
    }
    w = frame.x + frame.w
    h = Math.max(h, frame.y + frame.h)
  }
  out.w = w + PAD
  out.h = h + PAD
  return out
}

function under(id: string, kids: Map<string, DiagramNode[]>): string[] {
  return [id, ...(kids.get(id) ?? []).flatMap((k) => under(k.id, kids))]
}
