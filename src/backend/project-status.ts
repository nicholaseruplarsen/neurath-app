import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { messageLogFile, type LoggedMessage } from './message-log'
import { homedir, release } from 'node:os'
import { join } from 'node:path'
import type { Task } from '../shared/coordinator'
import type { InboxMessage, InboxRow } from '../shared/inbox'
import type { TicketView } from '../shared/tickets'
import type { ExperimentsFull } from '../shared/runlog'
import type { Field, ProjectDecision, ProjectSettings, ProjectSpend, ProjectStatus, ProjectsStatusView } from '../shared/project-status'
import type { ManagedChat } from './chats'
import { ORCHESTRATORS } from './orchestrators'
import { onHost } from './hosts'

interface Def {
  id: string
  name: string
  parent?: string
  lead?: string
  group?: string
  task?: RegExp
  tenants?: string[] | 'all'
  noSpend?: string
  oracleLedger?: boolean
  runlog?: boolean
  isGroup?: boolean
}

const DEFS: Def[] = [
  { id: 'compute', name: 'Compute', lead: 'Compute', group: 'Compute', tenants: 'all' },
  { id: 'neurath', name: 'Neurath', lead: 'Harness', group: 'Harness', noSpend: 'No compute tenant: Neurath runs on Claude usage, which no cap covers yet (a usage cap in coordinator settings would feed this)' }
]

const settingsFile = (dir: string) => join(dir, 'project-status.json')

function readSettings(dir: string): Record<string, ProjectSettings> {
  try {
    return JSON.parse(readFileSync(settingsFile(dir), 'utf8')) as Record<string, ProjectSettings>
  } catch {
    return {}
  }
}

const clean = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, max) : null)

export function setProjectSettings(dir: string, id: string, patch: ProjectSettings): ProjectSettings {
  if (!DEFS.some((d) => d.id === id)) throw new Error(`No project ${id}; they are ${DEFS.map((d) => d.id).join(', ')}`)
  if (!patch || typeof patch !== 'object') throw new Error('Pass { goal?, milestone?, milestoneDate? }')
  const all = readSettings(dir)
  const next: ProjectSettings = { ...all[id] }
  if ('goal' in patch) next.goal = clean(patch.goal, 300)
  if ('milestone' in patch) next.milestone = clean(patch.milestone, 200)
  if ('milestoneDate' in patch) {
    const d = clean(patch.milestoneDate, 10)
    if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error('milestoneDate is YYYY-MM-DD')
    next.milestoneDate = d
  }
  all[id] = Object.fromEntries(Object.entries(next).filter(([, v]) => v)) as ProjectSettings
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${settingsFile(dir)}.tmp`, JSON.stringify(all, null, 2))
  renameSync(`${settingsFile(dir)}.tmp`, settingsFile(dir))
  return all[id]
}

const resolvedFile = (dir: string) => join(dir, 'project-decisions-resolved.json')

function readResolved(dir: string): Record<string, string> {
  try {
    return JSON.parse(readFileSync(resolvedFile(dir), 'utf8')) as Record<string, string>
  } catch {
    return {}
  }
}

export function resolveDecision(dir: string, id: string): { id: string; at: string } {
  const key = String(id ?? '').trim()
  if (!key) throw new Error('Pass the decision’s id, from projects.status')
  const all = readResolved(dir)
  all[key] ??= new Date().toISOString()
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${resolvedFile(dir)}.tmp`, JSON.stringify(all, null, 2))
  renameSync(`${resolvedFile(dir)}.tmp`, resolvedFile(dir))
  return { id: key, at: all[key] }
}

type Sent = { from: string; to: string; at: string }
let logSeen: { size: number; rows: Sent[] } = { size: -1, rows: [] }
function loggedTo(dir: string): Sent[] {
  const f = messageLogFile(dir)
  let size: number
  try {
    size = statSync(f).size
  } catch {
    return []
  }
  if (size === logSeen.size) return logSeen.rows
  const rows: Sent[] = []
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line) continue
    try {
      const m = JSON.parse(line) as LoggedMessage
      if (m.to && m.to !== 'you' && m.kind !== 'task_update' && m.kind !== 'chat_update' && !m.kind.startsWith('inbox_')) rows.push({ from: m.from, to: m.to, at: m.at })
    } catch {
    }
  }
  logSeen = { size, rows }
  return rows
}

const onDevbox = /microsoft/i.test(release())
const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

function devbox(argv: string[], timeout = 25_000): Promise<string> {
  if (!onDevbox)
    return onHost('devbox', argv.map((a, i) => (i === 0 && a.startsWith('~/') ? a : sh(a))).join(' '), { timeout }).then(
      (out) => out.toString('utf8'),
      (e: Error) => Promise.reject(new Error(/timed out|SIGTERM|killed/i.test(e.message) ? 'no answer within 25 s' : e.message.replace(/^ssh devbox: /, '')))
    )
  const [cmd, args] = [argv[0].replace(/^~/, homedir()), argv.slice(1)]
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { timeout, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout)
      const said = (stderr || '').trim().split('\n').filter(Boolean).pop()
      reject(new Error((err as { killed?: boolean }).killed ? 'no answer within 25 s' : (said ?? err.message)))
    })
  )
}

const cache = new Map<string, { at: number; value?: unknown; pending?: Promise<unknown> }>()

async function cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  const age = hit && 'value' in hit ? Date.now() - hit.at : Infinity
  if (age < ttl) return hit!.value as T
  const stale = age < 10 * ttl
  if (hit?.pending) return stale ? (hit.value as T) : (hit.pending as Promise<T>)
  if (stale) {
    void refresh(key, hit, load).catch(() => undefined)
    return hit!.value as T
  }
  return refresh(key, hit, load)
}

async function refresh<T>(key: string, hit: { at: number; value?: unknown } | undefined, load: () => Promise<T>): Promise<T> {
  const pending = load()
  cache.set(key, { ...(hit ?? { at: 0 }), pending })
  try {
    const value = await pending
    cache.set(key, { at: Date.now(), value })
    return value
  } catch (e) {
    if (hit && 'value' in hit) cache.set(key, { at: hit.at, value: hit.value })
    else cache.delete(key)
    throw e
  }
}

interface Budget {
  day_spent: number
  month_spent: number
  day_cap: number
  month_cap: number
  global_day_spent: number
  global_day_cap: number
  global_month_spent: number
  global_month_cap: number
}

const budget = (tenant: string) =>
  cached(`budget:${tenant}`, 60_000, async () => {
    const out = await devbox(['~/.local/bin/compute', 'budget', '--tenant', tenant])
    const start = out.indexOf('{')
    try {
      return JSON.parse(out.slice(start)) as Budget
    } catch {
      throw new Error(out.trim().split('\n').pop() || 'no answer')
    }
  })

interface LedgerRow {
  kind?: string
  id?: string
  title?: string
  date?: string
  result?: string
  verdict?: string
  finding?: string
  next?: string[]
}

const LEDGER_SCRIPT = `S="\${SEER_COORD_STORE:-$HOME/.seer/coord-store}/ledger"
R=$(cat "$S/LATEST" 2>/dev/null)
[ -n "$R" ] || { echo "no LATEST in $S" >&2; exit 1; }
[ -s "$S/$R/experiment-ledger.jsonl" ] || { echo "run $R has no experiment-ledger.jsonl" >&2; exit 1; }
(cd "$S/$R" && grep ' experiment-ledger.jsonl$' SHA256SUMS | sha256sum -c --status) || { echo "run $R fails its SHA256SUMS check" >&2; exit 1; }
echo "coord store, run $R"; cat "$S/$R/experiment-ledger.jsonl"`

let ledgerSource = 'coord store'
const oracleLedger = () =>
  cached('seer-ledger', 5 * 60_000, async () => {
    const out = await devbox(['sh', '-c', LEDGER_SCRIPT], 60_000)
    const nl = out.indexOf('\n')
    ledgerSource = out.slice(0, nl).trim()
    return out.slice(nl + 1).split('\n').flatMap((l) => {
      try {
        return l.trim() ? [JSON.parse(l) as LedgerRow] : []
      } catch {
        return []
      }
    })
  })

export interface StatusInputs {
  dir: string
  chats: ManagedChat[]
  rows: InboxRow[]
  tasks: Task[]
  messages: InboxMessage[]
  handled: Record<string, string>
  working: (chat: string) => boolean
  board: (coordinator: string) => Promise<TicketView[]>
  runlog: () => Promise<ExperimentsFull>
}

const DAY = 24 * 3600_000
const DECISION_MS = 3 * DAY
const plain = (t: string) =>
  t
    .replace(/^\s*(?:[-*>#]+|\d+\.)\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/[`*_]+/g, '')
    .replace(/^\s*From [^:\n]{1,40}:\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
const sentence = (t: string, max = 220, min = 60) => {
  const one = plain(t)
  const cut = new RegExp(`^(.{${min},}?[.!?])(\\s|$)`).exec(one)?.[1] ?? one
  return cut.length > max ? `${cut.slice(0, max - 1)}…` : cut
}
const question = (t: string) => {
  const lines = t.split('\n').map((l) => l.trim()).filter(Boolean)
  return sentence([...lines].reverse().find((l) => l.includes('?')) ?? lines[0] ?? t, 240, 200)
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
function dateIn(text: string): string | null {
  const iso = /\b(\d{4}-\d{2}-\d{2})\b/.exec(text)
  if (iso) return iso[1]
  const m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? (\d{1,2})\b/i.exec(text) ?? /\b(\d{1,2}) (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i.exec(text)
  if (!m) return null
  const [mon, day] = /\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]]
  const month = MONTHS.indexOf(mon.toLowerCase())
  const now = new Date()
  let year = now.getUTCFullYear()
  if (Date.UTC(year, month, Number(day)) < now.getTime() - 120 * DAY) year++
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(Number(day)).padStart(2, '0')}`
}
const empty = (text: string, source?: string): Field<never> => ({ value: null, empty: text, ...(source ? { source } : {}) })

export async function projectsStatus(i: StatusInputs): Promise<ProjectsStatusView> {
  const settings = readSettings(i.dir)
  const resolved = readResolved(i.dir)
  const toChat = new Map<string, string[]>()
  const note = (to: string, at: string) => toChat.set(to, [...(toChat.get(to) ?? []), at])
  const leads = new Set(i.chats.filter((c) => c.role === 'coordinator').map((c) => c.id.slice(0, 8)))
  for (const m of [...loggedTo(i.dir), ...i.messages]) if (m.to !== 'you' && leads.has(m.from.slice(0, 8))) note(m.to.slice(0, 8), m.at)
  const answeredSince = (chat: string, at: string) =>
    (toChat.get(chat.slice(0, 8)) ?? []).some((x) => x > at) || !!i.tasks.find((t) => t.id === chat)?.log.some((l) => l.state === 'running' && l.at > at)
  const problems = new Set<string>()
  const byName = (n: string) => i.rows.find((r) => r.name === n && r.kind === 'orchestrator') ?? i.rows.find((r) => r.name === n)
  const chatOf = new Map(i.chats.map((c) => [c.id, c]))
  const boardName = (id: string) => {
    const n = i.rows.find((r) => r.id === id)?.name
    return n ? `${n}’s` : 'its'
  }
  const boards = new Map<string, Promise<TicketView[]>>()
  const boardOf = (id: string) => {
    if (!boards.has(id))
      boards.set(
        id,
        i.board(id).catch((e) => {
          problems.add(`${i.rows.find((r) => r.id === id)?.name ?? id.slice(0, 8)}'s board: ${(e as Error).message}`)
          return []
        })
      )
    return boards.get(id)!
  }
  const ledger = DEFS.some((d) => d.oracleLedger) ? oracleLedger().catch((e) => (problems.add(`Seer's experiment ledger (coord store on devbox): ${(e as Error).message}`), null)) : null
  const experiments = cached('runlog', 60_000, i.runlog).catch(() => null)
  const cards = await Promise.all(
    DEFS.map(async (d): Promise<ProjectStatus> => {
      const task = d.task ? [...i.tasks].reverse().find((t) => d.task!.test(t.title) && t.state !== 'closed') ?? [...i.tasks].reverse().find((t) => d.task!.test(t.title)) : undefined
      const leadRow = d.lead ? byName(d.lead) : task ? i.rows.find((r) => r.id === task.id) : undefined
      const chat = leadRow?.id ?? task?.id ?? null
      const lead = chatOf.get(chat ?? '')
      const ids = new Set<string>(chat ? [chat] : [])
      if (d.group) for (const r of i.rows) if (r.group === d.group) ids.add(r.id)
      if (!d.isGroup) for (const m of lead?.members ?? []) ids.add(m)
      for (const t of i.tasks) if (ids.has(t.coordinator)) ids.add(t.id)
      const projectTasks = i.tasks.filter((t) => ids.has(t.id) && t.id !== chat)
      const open = projectTasks.filter((t) => t.state !== 'closed')
      const running = open.filter((t) => i.working(t.id) || t.state === 'running')
      const coordinators = [...ids].filter((id) => chatOf.get(id)?.role === 'coordinator')
      const tickets = d.isGroup ? [] : (await Promise.all(coordinators.map(boardOf))).flat()
      const set = settings[d.id] ?? {}
      const who = leadRow?.name ?? d.lead ?? d.name

      const role = ORCHESTRATORS.find((o) => o.scope === lead?.scope)?.role
      const goal: Field<string> = set.goal
        ? { value: set.goal, source: 'set with projects.set' }
        : lead?.made?.brief
          ? { value: sentence(lead.made.brief.replace(/^You are [^,.]+,\s*(?:the\s+)?/i, '').replace(/^./, (c) => c.toUpperCase())), source: `${who}'s standing brief` }
          : role
            ? { value: sentence(role), source: `${who}'s role` }
            : task
              ? { value: task.title, source: 'its task title' }
              : empty('No goal set', 'projects.set (goal), or a standing brief on its orchestrator')

      const latest = leadRow?.latest ?? (task?.last ? { text: task.last, at: task.updatedAt, mine: true } : null)
      const status: Field<string> = !chat
        ? empty(`No ${d.lead ?? d.name} chat found`, 'list_agents')
        : latest
          ? { value: sentence(latest.text, 200), source: `${who}'s latest line, ${latest.at.slice(0, 16).replace('T', ' ')} UTC` }
          : empty('Nothing said yet', `${who}'s chat`)

      let result: ProjectStatus['result'] | null = null
      if (d.oracleLedger) {
        const rows = (await ledger)?.filter((r) => r.kind === 'experiment' && r.result) ?? []
        const last = rows.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))[0]
        if (last) result = { value: { text: `${last.title ?? last.id}: ${last.result}${last.verdict ? ` (${last.verdict})` : ''}`, at: last.date ?? null, url: null }, source: `Seer's experiment ledger, ${ledgerSource} (${rows.length} scored)` }
      }
      if (d.runlog) {
        const ex = await experiments
        if (ex?.ok) {
          const last = ex.experiments.filter((e) => e.labels.some((l) => /venture/i.test(l))).find((e) => e.outcome)
          if (last && !result) result = { value: { text: `E-${last.seq} ${last.title}: ${sentence(last.outcome!, 160)}`, at: last.modified ?? last.created, url: null }, source: 'Runlog' }
        }
      }
      if (!result) {
        const done = tickets.filter((t) => t.column === 'done').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
        const closed = task && task.state !== 'running' && task.last ? task : null
        result = done
          ? { value: { text: `${done.title}${done.pr ? ` (#${done.pr.number})` : ''}`, at: done.updatedAt, url: done.pr?.url ?? null }, source: `${done.id}, done on ${boardName(done.coordinator)} board` }
          : closed
            ? { value: { text: sentence(closed.last!, 200), at: closed.updatedAt, url: null }, source: 'its last report' }
            : empty('No result yet', d.isGroup ? undefined : 'a done ticket on its board, or a ledger of its experiments')
      }

      const mTicket = tickets.filter((t) => t.column !== 'done' && /^M\d+\b/.test(t.title)).sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }))[0]
      const next = d.oracleLedger ? (await ledger)?.find((r) => r.kind === 'cross-track')?.next?.[0] : undefined
      const milestone: ProjectStatus['milestone'] = set.milestone
        ? { value: { text: set.milestone, date: set.milestoneDate ?? null }, source: 'set with projects.set' }
        : mTicket
          ? { value: { text: mTicket.title, date: set.milestoneDate ?? dateIn(mTicket.title) }, source: `${mTicket.id} on its board` }
          : next
            ? { value: { text: sentence(next, 200), date: set.milestoneDate ?? null }, source: 'the ledger’s next bet' }
            : empty('No milestone set', 'projects.set (milestone, milestoneDate)')

      let spend: ProjectStatus['spend']
      if (d.tenants === 'all') {
        spend = await budget('seer').then(
          (b): Field<ProjectSpend> => ({ value: { tenants: ['all'], daySpent: b.global_day_spent, dayCap: b.global_day_cap, monthSpent: b.global_month_spent, monthCap: b.global_month_cap }, source: '`compute budget`, whole account' }),
          (e) => (problems.add(`compute budget: ${(e as Error).message}`), empty('Spend unavailable', '`compute budget` on devbox'))
        )
      } else if (d.tenants?.length) {
        const got = await Promise.all(d.tenants.map((t) => budget(t).catch((e) => (problems.add(`compute budget --tenant ${t}: ${(e as Error).message}`), null))))
        const ok = got.filter((b): b is Budget => !!b)
        spend = ok.length
          ? { value: { tenants: d.tenants, daySpent: sum(ok, 'day_spent'), dayCap: sum(ok, 'day_cap'), monthSpent: sum(ok, 'month_spent'), monthCap: sum(ok, 'month_cap') }, source: `\`compute budget --tenant ${d.tenants.join(', ')}\`` }
          : empty('Spend unavailable', '`compute budget` on devbox')
      } else spend = d.isGroup ? empty('') : empty(d.noSpend ?? 'No compute tenant')

      const now = Date.now()
      const asked = new Map<string, ProjectDecision>()
      const own = (id: string) => (d.isGroup ? id === chat : ids.has(id))
      const gone = (id: string) => i.tasks.find((x) => x.id === id)?.state === 'closed' || !!chatOf.get(id)?.archived || !chatOf.has(id)
      for (const m of i.messages) {
        if (m.to !== 'you' || now - Date.parse(m.at) > DECISION_MS) continue
        const from = m.about && own(m.about) ? m.about : own(m.from) ? m.from : null
        if (!from) continue
        if (i.handled[m.id] || resolved[m.id] || gone(from) || answeredSince(from, m.at)) {
          asked.delete(from)
          continue
        }
        asked.set(from, { id: m.id, chat: from, name: i.rows.find((r) => r.id === from)?.name ?? 'An agent', text: question(m.text), at: m.at, kind: m.kind, ...(m.reserved ? { reserved: m.reserved } : {}) })
      }
      for (const t of i.tasks) {
        const id = `task:${t.id}:${t.updatedAt}`
        if (own(t.id) && t.state === 'needs_you' && !asked.has(t.id) && t.last && !resolved[id] && !answeredSince(t.id, t.updatedAt))
          asked.set(t.id, { id, chat: t.id, name: i.rows.find((r) => r.id === t.id)?.name ?? t.title, text: question(t.last), at: t.updatedAt, kind: 'needs_you' })
      }
      const decisions = [...asked.values()].sort((a, b) => b.at.localeCompare(a.at))

      return { id: d.id, name: d.name, parent: d.parent ?? null, chat, lead: leadRow?.name ?? null, working: !!chat && i.working(chat), goal, status, result, milestone, spend, decisions, open: open.length, running: running.length, ...(d.isGroup ? { isGroup: true } : {}) }
    })
  )
  return { at: new Date().toISOString(), projects: cards, problems: [...problems] }
}

const sum = (bs: Budget[], k: keyof Budget) => Math.round(bs.reduce((n, b) => n + (Number(b[k]) || 0), 0) * 100) / 100
