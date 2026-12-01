import type { AgentGraph, GraphNode } from './graph'
import type { AgentStatus } from '../../../shared/graph'

const NODE_H = 50
const ROW_GAP = 10
const PAD = 12
const NODE_W = 196
const COL_GAP = 44
const INDENT = 22
const ROW_H = 44

export interface Placed {
  node: GraphNode
  x: number
  y: number
  depth: number
}

export interface Link {
  from: Placed
  to: Placed
  kind: 'spawned' | 'drives'
  d: string
}

export interface Layout {
  placed: Placed[]
  links: Link[]
  width: number | null
  height: number
  nodeW: number | null
  nodeH: number
}

export function layoutGraph(graph: AgentGraph, shape: 'wide' | 'indented' = 'wide'): Layout {
  if (shape === 'indented') return indented(graph)
  const { byId, children } = tree(graph)
  const placed = new Map<string, Placed>()
  let row = 0
  const place = (node: GraphNode, depth: number, seen: Set<string>): number => {
    seen.add(node.id)
    const kids = (children.get(node.id) ?? []).filter((k) => !seen.has(k.id))
    let y: number
    if (!kids.length) y = row++ * (NODE_H + ROW_GAP)
    else {
      const ys = kids.map((k) => place(k, depth + 1, seen))
      y = (ys[0] + ys[ys.length - 1]) / 2
    }
    placed.set(node.id, {
      node,
      x: PAD + depth * (NODE_W + COL_GAP),
      y: PAD + y,
      depth
    })
    return y
  }
  const root = byId.get(graph.root)
  const seen = new Set<string>()
  if (root) place(root, 0, seen)
  for (const n of graph.nodes) if (!seen.has(n.id)) place(n, root ? 1 : 0, seen)

  const links: Link[] = []
  for (const e of graph.edges) {
    const from = placed.get(e.from)
    const to = placed.get(e.to)
    if (!from || !to) continue
    const x1 = from.x + NODE_W
    const y1 = from.y + NODE_H / 2
    const x2 = to.x
    const y2 = to.y + NODE_H / 2
    const mid = (x1 + x2) / 2
    links.push({
      from,
      to,
      kind: e.kind,
      d: `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`
    })
  }
  const all = [...placed.values()]
  return {
    placed: all,
    links,
    width: Math.max(...all.map((p) => p.x + NODE_W), 0) + PAD,
    height: Math.max(...all.map((p) => p.y + NODE_H), 0) + PAD,
    nodeW: NODE_W,
    nodeH: NODE_H
  }
}

function tree(graph: AgentGraph) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const children = new Map<string, GraphNode[]>()
  for (const e of graph.edges) {
    const child = byId.get(e.to)
    if (!child || !byId.has(e.from)) continue
    children.set(e.from, [...(children.get(e.from) ?? []), child])
  }
  for (const list of children.values()) list.sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? ''))
  return { byId, children }
}

function indented(graph: AgentGraph): Layout {
  const { byId, children } = tree(graph)
  const gap = 6
  const placed = new Map<string, Placed>()
  let row = 0
  const visit = (node: GraphNode, depth: number) => {
    placed.set(node.id, {
      node,
      x: depth * INDENT,
      y: row++ * (ROW_H + gap),
      depth
    })
    for (const k of children.get(node.id) ?? []) if (!placed.has(k.id)) visit(k, depth + 1)
  }
  const root = byId.get(graph.root)
  if (root) visit(root, 0)
  for (const n of graph.nodes) if (!placed.has(n.id)) visit(n, root ? 1 : 0)
  const links: Link[] = []
  for (const e of graph.edges) {
    const from = placed.get(e.from)
    const to = placed.get(e.to)
    if (!from || !to) continue
    const tx = from.x + 11
    const cy = to.y + ROW_H / 2
    links.push({
      from,
      to,
      kind: e.kind,
      d: `M${tx},${from.y + ROW_H} L${tx},${cy - 6} Q${tx},${cy} ${tx + 6},${cy} L${to.x},${cy}`
    })
  }
  const all = [...placed.values()]
  return {
    placed: all,
    links,
    width: null,
    height: Math.max(...all.map((p) => p.y + ROW_H), 0),
    nodeW: null,
    nodeH: ROW_H
  }
}

const ACTIVE: AgentStatus[] = ['spawning', 'running', 'tool', 'waiting']

export function isActive(status: AgentStatus): boolean {
  return ACTIVE.includes(status)
}

const STATUS_LABEL: Record<AgentStatus, string> = {
  spawning: 'Starting',
  running: 'Working',
  tool: 'Running a tool',
  waiting: 'Waiting on its agents',
  idle: 'Idle',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped'
}

export function statusLabel(status: AgentStatus): string {
  return STATUS_LABEL[status]
}

export const QUIET_MS = 10 * 60_000

export function shownState(n: GraphNode, now = Date.now()): GraphNode['state'] {
  return isActive(n.state) && n.updatedAt && now - Date.parse(n.updatedAt) > QUIET_MS ? 'idle' : n.state
}

export function nodeLine(n: GraphNode, now = Date.now()): string {
  if (shownState(n, now) !== n.state) return `Quiet for ${span(now - Date.parse(n.updatedAt!))} · its log stopped mid-turn`
  if (n.state === 'tool' && n.currentTool) return `${n.currentTool.name} ${n.currentTool.summary}`.trim()
  if (n.state === 'failed' || n.state === 'stopped') return n.error ? `${statusLabel(n.state)}: ${n.error}` : statusLabel(n.state)
  if (n.state === 'done') {
    const took = n.startedAt && n.endedAt ? Date.parse(n.endedAt) - Date.parse(n.startedAt) : NaN
    return `Done${Number.isFinite(took) ? ` in ${span(took)}` : ''} · ${n.toolCalls} tool call${n.toolCalls === 1 ? '' : 's'}`
  }
  if (n.state === 'idle' && n.updatedAt) return `Idle · last active ${span(now - Date.parse(n.updatedAt))} ago`
  return n.lastText ?? statusLabel(n.state)
}

function span(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

export function roleLabel(n: GraphNode): string | null {
  if (n.kind === 'orchestrator') return 'Orchestrator'
  if (n.kind === 'codex') return 'Codex'
  if (!n.role || n.role === 'other' || n.role === 'worker') return n.agentType && n.agentType !== 'general-purpose' ? n.agentType : null
  return n.role[0].toUpperCase() + n.role.slice(1)
}
