import type { BoardHolder, BoardView } from '../../../shared/board'
import { nameHue, type InboxRow } from '../../../shared/inbox'

export const BOARD_MEMBERS_KEY = 'board.members'

export interface Member {
  id: string
  name: string
  row: InboxRow | null
  holder: BoardHolder | null
  doing: string | null
  live: boolean
}

export interface RoleGroup {
  role: string
  hue: number
  members: Member[]
}

const RANK = ['Owner', 'COO', 'CTO', 'CRO', 'Lead', 'SRE', 'SWE', 'RS', 'Ops', 'Codex', 'Gemini', 'CLI', 'Closed']
const HUES: Record<string, number> = { Owner: 24, COO: 280, CTO: 205, CRO: 150, Lead: 40, SRE: 0, SWE: 215, RS: 170, Ops: 15, Codex: 190, Gemini: 255, CLI: 90, Closed: 220 }

export const roleHue = (role: string) => HUES[role] ?? nameHue(role)

export const CARD_W = 300

export function cardSpot(anchor: { left: number; top: number }, view: { w: number; h: number }, cardH: number): { left: number; top: number } {
  const left = Math.max(8, Math.min(view.w - CARD_W - 8, anchor.left - CARD_W - 12))
  const top = Math.max(8, Math.min(view.h - cardH - 8, anchor.top - 16))
  return { left, top }
}

export const STATE_LABEL: Record<InboxRow['state'], string> = { working: 'Working', needs_you: 'Needs you', idle: 'Idle', done: 'Done' }

function roleOf(id: string, row: InboxRow | null, holder: BoardHolder | null, leads: string[]): string {
  if (holder?.harness === 'you') return 'Owner'
  if (row) return leads.includes(id) && row.role === 'SWE' ? 'Lead' : row.role || 'SWE'
  if (holder && holder.harness !== 'claude') return holder.harness === 'cli' ? 'CLI' : holder.harness[0].toUpperCase() + holder.harness.slice(1)
  return 'Closed'
}

export function channelMembers(leads: string[], rows: InboxRow[], views: BoardView[]): RoleGroup[] {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const holders = new Map<string, BoardHolder>()
  for (const v of views) {
    for (const t of v.tasks) if (t.column !== 'done') for (const h of [t.lease?.holder, t.assignee]) if (h) holders.set(h.id, h)
    for (const p of v.posts) holders.set(p.from.id, p.from)
  }
  const ids = new Set<string>([...leads, ...rows.filter((r) => r.owner && leads.includes(r.owner) && !r.archived).map((r) => r.id), ...holders.keys()])
  const groups = new Map<string, RoleGroup>()
  for (const id of ids) {
    const row = byId.get(id) ?? null
    const holder = holders.get(id) ?? null
    if (!row && !holder) continue
    const role = roleOf(id, row, holder, leads)
    const m: Member = { id, name: row?.name ?? holder?.name ?? id.slice(0, 8), row, holder, doing: row?.doing ?? null, live: row?.state === 'working' || row?.state === 'needs_you' }
    let g = groups.get(role)
    if (!g) groups.set(role, (g = { role, hue: roleHue(role), members: [] }))
    g.members.push(m)
  }
  const rank = (r: string) => (RANK.includes(r) ? RANK.indexOf(r) : RANK.indexOf('Codex') - 0.5)
  for (const g of groups.values()) g.members.sort((a, b) => Number(b.live) - Number(a.live) || a.name.localeCompare(b.name))
  return [...groups.values()].sort((a, b) => rank(a.role) - rank(b.role) || a.role.localeCompare(b.role))
}
