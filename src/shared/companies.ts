import type { DiagramNode, DiagramState } from './diagram'

export type SwarmState = DiagramState | 'waiting'

export const SWARM_STATES: SwarmState[] = ['working', 'waiting', 'needs_you', 'idle', 'done', 'failed']

export const SWARM_LABEL: Record<SwarmState, string> = { working: 'working', waiting: 'waiting', needs_you: 'needs you', idle: 'idle', done: 'done', failed: 'failed' }

export interface CompanyLead {
  id: string
  name: string
  createdAt: string
}

export interface SwarmAgent {
  id: string
  name: string
  role: string | null
  kind: DiagramNode['kind']
  state: SwarmState
  doing: string | null
  parent: string | null
  at: string | null
}

export interface Company {
  id: string
  name: string
  agents: SwarmAgent[]
  counts: Record<SwarmState, number>
}

export interface CompaniesView {
  companies: Company[]
}

const zero = (): Record<SwarmState, number> => ({ working: 0, waiting: 0, needs_you: 0, idle: 0, done: 0, failed: 0 })

export function liveNodes(nodes: DiagramNode[], archived: ReadonlySet<string>, keep: ReadonlySet<string> = new Set()): DiagramNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const dead = (n: DiagramNode) => !keep.has(n.id) && (n.state === 'done' || archived.has(n.id))
  const liveParent = (n: DiagramNode): string | null => {
    const seen = new Set<string>()
    let p = n.parent
    while (p && !seen.has(p)) {
      seen.add(p)
      const up = byId.get(p)
      if (!up || !dead(up)) return p
      p = up.parent
    }
    return null
  }
  return nodes.filter((n) => !dead(n)).map((n) => {
    const parent = liveParent(n)
    return parent === n.parent ? n : { ...n, parent }
  })
}

export function companiesFrom(all: DiagramNode[], leads: CompanyLead[], archived: ReadonlySet<string> = new Set()): CompaniesView {
  const nodes = liveNodes(all, archived, new Set(leads.map((l) => l.id)))
  const kids = new Map<string, DiagramNode[]>()
  for (const n of nodes) if (n.parent) kids.set(n.parent, [...(kids.get(n.parent) ?? []), n])
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const leadIds = new Set(leads.map((l) => l.id))
  const companies = leads.map((l): Company => {
    const top = byId.get(l.id)
    const list: DiagramNode[] = [top ? { ...top, parent: null } : { id: l.id, kind: 'orchestrator', name: l.name, role: 'Lead', parent: null, state: 'idle', scope: null, cwd: null, at: null }]
    const seen = new Set([l.id])
    for (let i = 0; i < list.length; i++)
      for (const k of kids.get(list[i].id) ?? []) {
        if (seen.has(k.id) || leadIds.has(k.id)) continue
        seen.add(k.id)
        list.push(k)
      }
    const agents = withWaiting(list)
    const counts = zero()
    for (const a of agents) counts[a.state]++
    return { id: l.id, name: top?.name ?? l.name, agents, counts }
  })
  return { companies }
}

function withWaiting(list: DiagramNode[]): SwarmAgent[] {
  const kids = new Map<string, DiagramNode[]>()
  for (const n of list) if (n.parent) kids.set(n.parent, [...(kids.get(n.parent) ?? []), n])
  const busyBelow = (id: string, seen = new Set<string>()): boolean =>
    (kids.get(id) ?? []).some((k) => !seen.has(k.id) && (seen.add(k.id), k.state === 'working' || busyBelow(k.id, seen)))
  return list.map((n) => {
    const state: SwarmState = n.state === 'idle' && (n.waiting || busyBelow(n.id)) ? 'waiting' : n.state
    return { id: n.id, name: n.name, role: n.role?.trim() || null, kind: n.kind, state, doing: n.doing && n.doing !== n.name ? n.doing : null, parent: n.parent, at: n.at }
  })
}

export function companySummary(c: Company): string {
  const n = c.agents.length - 1
  const parts = [`${n} agent${n === 1 ? '' : 's'}`]
  if (c.counts.working) parts.push(`${c.counts.working} working`)
  if (c.counts.needs_you) parts.push(`${c.counts.needs_you} need${c.counts.needs_you === 1 ? 's' : ''} you`)
  return parts.join(' · ')
}

export function findCompany(companies: Company[], ref: string): Company | undefined {
  const r = ref.trim().toLowerCase()
  return companies.find((c) => c.id === r || c.name.toLowerCase() === r) ?? (r.length >= 8 ? companies.find((c) => c.id.startsWith(r)) : undefined)
}
