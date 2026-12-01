import type { TicketColumn } from './tickets'

export type BoardHarness = 'claude' | 'codex' | 'gemini' | 'cli' | 'you'

export interface BoardHolder {
  id: string
  name: string | null
  harness: BoardHarness
}

export interface BoardLease {
  holder: BoardHolder
  claimedAt: string
  until: string
}

export type BoardPostKind = 'text' | 'structured' | 'system' | 'followup'

export interface BoardPost {
  id: string
  at: string
  channel: string
  thread: string | null
  from: BoardHolder
  kind: BoardPostKind
  body: string
  schema?: string
  data?: unknown
}

export interface BoardSchedule {
  id: string
  channel: string
  thread: string | null
  by: BoardHolder
  body: string
  due: string
  createdAt: string
  firedAt: string | null
}

export interface BoardTask {
  id: string
  title: string
  note: string | null
  column: TicketColumn
  chat: string | null
  chatTitle: string | null
  pr: { number: number; url: string | null } | null
  labels: string[]
  blockedBy: string[]
  openBlockers: string[]
  lease: BoardLease | null
  assignee: BoardHolder | null
  watchers: string[]
  ready: boolean
  posts: number
  lastPost: BoardPost | null
  createdAt: string
  updatedAt: string
}

export interface BoardView {
  channel: { id: string; name: string | null }
  now: string
  tasks: BoardTask[]
  posts: BoardPost[]
  schedules: BoardSchedule[]
}

export interface BoardThreadView {
  task: BoardTask | null
  posts: BoardPost[]
  schedules: BoardSchedule[]
}

export const BOARD_ACTIONS = ['read', 'thread', 'claim', 'renew', 'release', 'complete', 'post', 'schedule', 'unschedule', 'watch', 'unwatch', 'add', 'set'] as const
export type BoardAction = (typeof BOARD_ACTIONS)[number]

export const LEASE_DEFAULT_MIN = 15
export const LEASE_MAX_MIN = 240

type Field = { type: 'string' | 'number' | 'boolean'; enum?: readonly string[]; required?: boolean }

export const POST_SCHEMAS: Record<string, { about: string; fields: Record<string, Field> }> = {
  status: { about: 'Where the work stands', fields: { state: { type: 'string', enum: ['started', 'progress', 'blocked', 'done'], required: true }, note: { type: 'string' } } },
  ci: { about: 'A CI or check result', fields: { state: { type: 'string', enum: ['pending', 'pass', 'fail'], required: true }, pr: { type: 'number' }, url: { type: 'string' } } },
  review: { about: 'A review verdict', fields: { verdict: { type: 'string', enum: ['approve', 'changes', 'comment'], required: true }, notes: { type: 'string' } } },
  handoff: { about: 'Handing the work to someone else', fields: { summary: { type: 'string', required: true }, to: { type: 'string' } } }
}

export function checkPostData(schema: string, data: unknown): string | null {
  const s = POST_SCHEMAS[schema]
  if (!s) return `No post schema ${schema}; one of ${Object.keys(POST_SCHEMAS).join(', ')}`
  if (!data || typeof data !== 'object' || Array.isArray(data)) return `A ${schema} post needs data, an object`
  const d = data as Record<string, unknown>
  for (const k of Object.keys(d)) if (!s.fields[k]) return `${schema} has no field ${k}; its fields are ${Object.keys(s.fields).join(', ')}`
  for (const [k, f] of Object.entries(s.fields)) {
    const v = d[k]
    if (v === undefined || v === null) {
      if (f.required) return `${schema}.${k} is required`
      continue
    }
    if (typeof v !== f.type) return `${schema}.${k} is a ${f.type}`
    if (f.enum && !f.enum.includes(v as string)) return `${schema}.${k} is one of ${f.enum.join(', ')}`
  }
  return null
}

export function parseDuration(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v * 60_000
  const m = /^\s*(\d+(?:\.\d+)?)\s*(s|sec|m|min|h|hr|d)?\s*$/i.exec(String(v ?? ''))
  if (!m) return null
  const unit = (m[2] ?? 'm').toLowerCase()
  const ms = { s: 1000, sec: 1000, m: 60_000, min: 60_000, h: 3_600_000, hr: 3_600_000, d: 86_400_000 }[unit]!
  const n = Number(m[1]) * ms
  return n > 0 ? n : null
}

export const leaseLive = (l: BoardLease | null | undefined, now = Date.now()): boolean => !!l && Date.parse(l.until) > now

export const BOARD_TOOL = {
  name: 'board',
  description: `The Board: your coordinator’s tickets as threads you can claim, post on and schedule follow-ups in (the same board Owner sees, and Codex or Gemini through \`npm run board\`). Actions: read (tickets; ready ones are claimable), thread (a ticket’s posts), claim (ticket, or ready:true for the oldest ready one; label narrows it; lease, default ${LEASE_DEFAULT_MIN}m), renew (ticket, lease), release, complete (ticket, body, pr), post (ticket or none for the channel; body, or schema ${Object.keys(POST_SCHEMAS).join('/')} with data), schedule (body, in like 5m or at; ticket optional: wakes you then), unschedule (id), watch/unwatch (ticket: replies, status and label changes wake you), add (title, note, labels, blockedBy), set (ticket; labels, add_labels, remove_labels, blockedBy, title, note). Claimed and created tickets wake you on replies without watch.`,
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: BOARD_ACTIONS },
      ticket: { type: 'string', description: 'T-3' },
      board: { type: 'string', description: 'Another coordinator’s board (its chat id); defaults to yours' },
      ready: { type: 'boolean' },
      label: { type: 'string' },
      lease: { type: 'string', description: 'Like 15m or 1h' },
      body: { type: 'string' },
      schema: { type: 'string', enum: Object.keys(POST_SCHEMAS) },
      data: { type: 'object' },
      in: { type: 'string', description: 'Like 5m' },
      at: { type: 'string' },
      id: { type: 'string' },
      title: { type: 'string' },
      note: { type: 'string' },
      pr: { type: 'string' },
      labels: { type: 'array', items: { type: 'string' } },
      add_labels: { type: 'array', items: { type: 'string' } },
      remove_labels: { type: 'array', items: { type: 'string' } },
      blockedBy: { type: 'array', items: { type: 'string' } },
      include_done: { type: 'boolean' }
    },
    required: ['action']
  }
}
