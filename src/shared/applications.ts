export const APP_STATUSES = ['to apply', 'applied', 'interview', 'pass', 'yes'] as const
export type AppStatus = (typeof APP_STATUSES)[number]

export interface Application {
  id: string
  program: string
  link: string
  deadline: string
  status: AppStatus
  appliedOn: string
  file: string | null
  source: string | null
  notes: string
  addedAt: string
  updatedAt: string
}

export type ApplicationPatch = Partial<Pick<Application, 'program' | 'link' | 'deadline' | 'status' | 'appliedOn' | 'notes'>>
export type ApplicationInput = ApplicationPatch & { id?: string; file?: string | null; source?: string | null; addedAt?: string }

export interface ApplicationsView {
  rows: Application[]
  counts: Record<AppStatus, number>
  store: string
}

export const APPLICATIONS_RULE = ''

export const EDITABLE = ['program', 'link', 'deadline', 'status', 'appliedOn', 'notes'] as const
export type EditableKey = (typeof EDITABLE)[number]

export const isStatus = (s: unknown): s is AppStatus => typeof s === 'string' && (APP_STATUSES as readonly string[]).includes(s)

const ISO = /^(\d{4})-(\d{2})-(\d{2})\b/

export function deadlineAt(deadline: string): number | null {
  const m = ISO.exec(deadline.trim())
  if (!m) return null
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3])
  return Number.isNaN(t) ? null : t
}

export function deadlineLabel(deadline: string, now: Date): string {
  const d = deadline.trim()
  const at = deadlineAt(d)
  if (at === null) return d
  const day = new Date(at)
  const label = day.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC', ...(day.getUTCFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
  return `${label}${d.slice(10)}`
}

export function daysLeft(deadline: string, now: Date): number | null {
  const at = deadlineAt(deadline)
  if (at === null) return null
  return Math.round((at - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000)
}

export function normalLink(link: string): string {
  const l = link.trim()
  if (!l) return ''
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(l) ? l : `https://${l}`
}

export function checkPatch(p: unknown): ApplicationPatch {
  if (!p || typeof p !== 'object') throw new Error('Pass the fields to change as an object: program, link, deadline, status, appliedOn, notes')
  const out: ApplicationPatch = {}
  for (const [k, v] of Object.entries(p as Record<string, unknown>)) {
    if (!(EDITABLE as readonly string[]).includes(k)) {
      if (['id', 'file', 'source', 'addedAt', 'updatedAt'].includes(k)) continue
      throw new Error(`${k} isn’t a column; the columns are ${EDITABLE.join(', ')}`)
    }
    if (typeof v !== 'string') throw new Error(`${k} is text`)
    if (k === 'status') {
      if (!isStatus(v)) throw new Error(`status is one of ${APP_STATUSES.join(', ')}`)
      out.status = v
    } else if (k === 'appliedOn') {
      const s = v.trim()
      if (s && (!ISO.test(s) || s.length !== 10)) throw new Error('appliedOn is a date, YYYY-MM-DD, or empty')
      out.appliedOn = s
    } else if (k === 'link') out.link = normalLink(v)
    else out[k as 'program' | 'deadline' | 'notes'] = k === 'notes' ? v : v.trim()
  }
  return out
}

export function makeRow(input: ApplicationInput, id: string, at: string): Application {
  const p = checkPatch(input)
  if (!p.program) throw new Error('A row needs a program name')
  return {
    id: input.id || id,
    program: p.program,
    link: p.link ?? '',
    deadline: p.deadline ?? '',
    status: p.status ?? 'to apply',
    appliedOn: p.appliedOn ?? '',
    file: input.file ?? null,
    source: input.source ?? null,
    notes: p.notes ?? '',
    addedAt: input.addedAt ?? at,
    updatedAt: at
  }
}

export function patchRow(row: Application, patch: ApplicationPatch, at: string): Application {
  const next = { ...row, ...patch, updatedAt: at }
  if (patch.status && patch.status !== 'to apply' && row.status === 'to apply' && !next.appliedOn && patch.appliedOn === undefined) next.appliedOn = at.slice(0, 10)
  if (!next.program) throw new Error('A row needs a program name')
  return next
}

export function countByStatus(rows: Application[]): Record<AppStatus, number> {
  const c = Object.fromEntries(APP_STATUSES.map((s) => [s, 0])) as Record<AppStatus, number>
  for (const r of rows) c[r.status]++
  return c
}

export type SortKey = 'program' | 'link' | 'deadline' | 'status' | 'appliedOn' | 'file' | 'notes'
export interface Sort {
  key: SortKey
  dir: 'asc' | 'desc'
}
export const DEFAULT_SORT: Sort = { key: 'deadline', dir: 'asc' }

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })

export function sortRows(rows: Application[], sort: Sort): Application[] {
  const sign = sort.dir === 'asc' ? 1 : -1
  const key = (r: Application): string | number | null => {
    switch (sort.key) {
      case 'deadline':
        return deadlineAt(r.deadline)
      case 'status':
        return APP_STATUSES.indexOf(r.status)
      case 'file':
        return r.file ? r.file.split('/').pop()! : null
      default:
        return r[sort.key] || null
    }
  }
  return [...rows].sort((a, b) => {
    const x = key(a)
    const y = key(b)
    if (x === null && y === null) return byText(a.program, b.program)
    if (x === null) return 1
    if (y === null) return -1
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : byText(String(x), String(y))
    return c ? sign * c : byText(a.program, b.program)
  })
}

export function filterRows(rows: Application[], statuses: AppStatus[], query: string): Application[] {
  const q = query.trim().toLowerCase()
  return rows.filter((r) => (statuses.length === 0 || statuses.includes(r.status)) && (!q || [r.program, r.link, r.deadline, r.notes].some((v) => v.toLowerCase().includes(q))))
}

interface Seed {
  program: string
  link: string
  deadline: string
  status: AppStatus
  appliedOn?: string
  notes?: string
  sources?: string[]
}

const SCRATCH = '~/scratch'
const INVESTOR = '~/Desktop/Venture Investor Stuff/VCs'

export const SEED: Seed[] = [
  { program: 'Thiel Fellowship', link: 'https://thielfellowship.org', deadline: 'rolling', status: 'to apply' },
  { program: 'Greylock Edge', link: 'https://greylock.com/edge', deadline: 'rolling', status: 'to apply' },
  { program: 'Conviction Embed', link: 'https://embed.conviction.com', deadline: '2026-12-09', status: 'to apply', notes: 'Draft attached.', sources: [`${SCRATCH}/2026-11-18/Conviction-Embed-application-draft.md`] },
  { program: 'HF0 Residency', link: 'https://www.hf0.com', deadline: 'rolling', status: 'to apply' },
  { program: 'PearX (Pear VC)', link: 'https://pear.vc/pearx', deadline: 'rolling', status: 'to apply', notes: 'W27 late review.' },
  { program: 'South Park Commons (SPC)', link: 'https://www.southparkcommons.com/', deadline: 'rolling', status: 'to apply' },
  { program: 'Entrepreneurs First (The Bridge)', link: 'https://www.join-thebridge.com/apply', deadline: '2027-01-10', status: 'to apply', notes: 'Nov 23, 2026 round passed; next is Jan 10, 2027. Draft attached.', sources: [`${SCRATCH}/2026-11-23/EF-Bridge-application-draft.md`] },
  { program: 'AppWorks AW#34', link: 'https://appworks.tw/incubator/', deadline: '2026-11-29 first round; final Dec 27', status: 'to apply', notes: '0% equity.' },
  { program: 'Standard Capital', link: 'https://www.standardcap.com/apply', deadline: '2026-12-01 9pm PT', status: 'to apply', notes: 'Post-PMF Series A only.' },
  { program: 'MiraclePlus', link: 'https://www.miracleplus.com/en/apply', deadline: '2026-12-12 8pm Beijing', status: 'to apply', notes: '$300K for 7%, Beijing.' },
  { program: 'Antler', link: 'https://www.antler.co/apply', deadline: 'rolling', status: 'to apply' },
  { program: 'Forum Ventures', link: 'https://lp.forumvc.com/pitch-us-form', deadline: 'rolling', status: 'to apply' },
  { program: 'Alchemist Accelerator', link: 'https://www.alchemistaccelerator.com/apply', deadline: 'rolling', status: 'to apply', notes: 'B2B.' },
  { program: 'Techstars', link: 'https://www.techstars.com/', deadline: '2026-11-18 11:59pm PT', status: 'applied', appliedOn: '2026-11-18', notes: 'Anywhere track. No application .md found.' },
  { program: 'Y Combinator (YC)', link: 'https://www.ycombinator.com/apply', deadline: 'W27 late apps open', status: 'applied', notes: 'On-time deadline closed Nov 2.', sources: [`${INVESTOR}/YC/YC-W27-application.md`, `${SCRATCH}/2026-11-18/YC-W27-application.md`] },
  { program: 'a16z Speedrun', link: 'https://speedrun.a16z.com/apply', deadline: 'SR009 opens spring 2027', status: 'applied', notes: 'SR008 closed Nov 1.', sources: [`${INVESTOR}/a16z app/a16z-SR008-application.md`, `${SCRATCH}/2026-11-18/a16z-SR008-application.md`] },
  { program: 'Alliance ALL19', link: 'https://alliance.xyz/apply', deadline: '2026-11-18 23:59 UTC', status: 'applied', appliedOn: '2026-11-18', notes: 'Crypto/onchain.', sources: [`${SCRATCH}/2026-11-18/Alliance-ALL19-application.md`, '~/Downloads/Alliance-ALL19-application.md'] },
  { program: 'cyber•Fund (The Monastery)', link: 'https://cyber.fund/apply', deadline: 'rolling', status: 'applied', appliedOn: '2026-12-01', notes: '$2M uncapped SAFE + 5%, 12 weeks hybrid.', sources: [`${SCRATCH}/2026-12-01/cyber-Fund-Monastery-application.md`] },
  { program: 'Cofound Partners (Solo)', link: 'https://cofoundpartners.com/solo', deadline: '', status: 'to apply', notes: 'US, Canada and UK founders only; Owner isn’t one, so likely ineligible.' }
]
