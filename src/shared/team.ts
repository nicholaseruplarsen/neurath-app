import type { HubItemState } from './hub'

export interface TeamMember { id: string; name: string; joinedAt: string }
export interface TeamItem { id: string; text: string; state: HubItemState; finding: string | null; by: string; at: string }
export interface TeamSeat { member: string; mandate: string | null; items: TeamItem[] }
export interface TeamEntry { id: string; by: string; title: string; text: string; at: string }
export interface TeamProject { id: string; title: string; goal: string; judge: string | null; createdAt: string; seats: TeamSeat[]; log: TeamEntry[] }
export interface TeamState { version: 1; members: TeamMember[]; projects: TeamProject[] }

export type TeamAction =
  | { type: 'addMember'; name: string }
  | { type: 'addProject'; title: string; goal?: string; judge?: string | null }
  | { type: 'addItem'; project: string; member: string; text: string }
  | { type: 'setItem'; project: string; item: string; state: HubItemState; finding?: string | null }
  | { type: 'publish'; project: string; member: string; title: string; text: string }

export type TeamResult = { ok: true; state: TeamState } | { ok: false; reason: string }
export type TeamView = { ok: true; dir: string; state: TeamState } | { ok: false; reason: string }

export const emptyTeam = (): TeamState => ({ version: 1, members: [], projects: [] })

const STATES: HubItemState[] = ['todo', 'doing', 'done']
const line = (v: unknown): string | null => (typeof v === 'string' && v.trim() && !/[\r\n]/.test(v) ? v.trim() : null)
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

export function teamSlug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
}

function freshId(base: string, taken: string[]): string {
  const root = teamSlug(base) || 'x'
  let id = root
  for (let n = 2; taken.includes(id); n++) id = `${root}-${n}`
  return id
}

export function parseTeam(raw: string | null): TeamState {
  if (!raw) return emptyTeam()
  const v = JSON.parse(raw) as Partial<TeamState>
  if (v.version !== 1 || !Array.isArray(v.members) || !Array.isArray(v.projects)) throw new Error('team.json is not a version 1 team store')
  return v as TeamState
}

export function applyTeam(state: TeamState, action: TeamAction, now: Date): TeamResult {
  const at = now.toISOString()
  const a = action as Record<string, unknown>
  const project = typeof a.project === 'string' ? state.projects.find((p) => p.id === a.project) : undefined
  const withProject = (p: TeamProject): TeamResult => ({ ok: true, state: { ...state, projects: state.projects.map((q) => (q.id === p.id ? p : q)) } })
  switch (action?.type) {
    case 'addMember': {
      const name = line(a.name)
      if (!name) return { ok: false, reason: 'Give the member a one-line name.' }
      if (state.members.some((m) => m.name.toLowerCase() === name.toLowerCase())) return { ok: false, reason: `${name} is already a member.` }
      const id = freshId(name, state.members.map((m) => m.id))
      return { ok: true, state: { ...state, members: [...state.members, { id, name, joinedAt: at }] } }
    }
    case 'addProject': {
      const title = line(a.title)
      if (!title) return { ok: false, reason: 'Give the project a one-line title.' }
      const judge = a.judge == null || a.judge === '' ? null : line(a.judge)
      if (a.judge != null && a.judge !== '' && !judge) return { ok: false, reason: 'The judge must be one command on one line.' }
      const id = freshId(title, state.projects.map((p) => p.id))
      return { ok: true, state: { ...state, projects: [...state.projects, { id, title, goal: text(a.goal) ?? '', judge, createdAt: at, seats: [], log: [] }] } }
    }
    case 'addItem': {
      if (!project) return { ok: false, reason: 'No such team project.' }
      if (!state.members.some((m) => m.id === a.member)) return { ok: false, reason: 'No such member.' }
      const body = line(a.text)
      if (!body) return { ok: false, reason: 'Give the item one line of text.' }
      const ids = project.seats.flatMap((s) => s.items.map((i) => i.id))
      const item: TeamItem = { id: freshId(body, ids), text: body, state: 'todo', finding: null, by: a.member as string, at }
      const has = project.seats.some((s) => s.member === a.member)
      const seats = has ? project.seats.map((s) => (s.member === a.member ? { ...s, items: [...s.items, item] } : s)) : [...project.seats, { member: a.member as string, mandate: null, items: [item] }]
      return withProject({ ...project, seats })
    }
    case 'setItem': {
      if (!project) return { ok: false, reason: 'No such team project.' }
      if (!STATES.includes(a.state as HubItemState)) return { ok: false, reason: 'State must be todo, doing or done.' }
      if (!project.seats.some((s) => s.items.some((i) => i.id === a.item))) return { ok: false, reason: 'No such item.' }
      const finding = a.finding === undefined ? undefined : a.finding === null ? null : line(a.finding)
      const seats = project.seats.map((s) => ({ ...s, items: s.items.map((i) => (i.id === a.item ? { ...i, state: a.state as HubItemState, finding: finding === undefined ? i.finding : finding, at } : i)) }))
      return withProject({ ...project, seats })
    }
    case 'publish': {
      if (!project) return { ok: false, reason: 'No such team project.' }
      if (!state.members.some((m) => m.id === a.member)) return { ok: false, reason: 'No such member.' }
      const title = line(a.title)
      const body = text(a.text)
      if (!title) return { ok: false, reason: 'Give the entry a one-line title.' }
      if (!body) return { ok: false, reason: 'The entry is empty.' }
      const entry: TeamEntry = { id: `${at.replace(/[^0-9]/g, '').slice(0, 14)}-${teamSlug(title)}`, by: a.member as string, title, text: body, at }
      return withProject({ ...project, log: [entry, ...project.log] })
    }
    default:
      return { ok: false, reason: 'Unknown team action. Use addMember, addProject, addItem, setItem or publish.' }
  }
}

export function teamCounts(p: TeamProject): Record<HubItemState, number> {
  const n: Record<HubItemState, number> = { todo: 0, doing: 0, done: 0 }
  for (const s of p.seats) for (const i of s.items) n[i.state]++
  return n
}
