import { readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readTasks } from './tickets'
import { awayCall } from './away'
import { ChatRegistry } from './chats'
import { DWELL_STATES, type DwellBy, type DwellRow, type DwellView } from '../shared/machines'

const DAY = 86_400_000
type Ship = { pr?: number; state?: string; startedAt?: string; endedAt?: string }
type Ticket = { chat: string | null; pr: { number: number } | null }

const readJson = <T,>(f: string): T | null => {
  try {
    return JSON.parse(readFileSync(f, 'utf8')) as T
  } catch {
    return null
  }
}

export type ShipSpan = { pr: number; open: number; merged: number | null }

export function shipSpans(): ShipSpan[] {
  const out: ShipSpan[] = []
  const dir = join(homedir(), '.neurath', 'ships')
  let files: string[] = []
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json'))
  } catch {}
  for (const f of files) {
    const s = readJson<Ship>(join(dir, f))
    const open = Date.parse(s?.startedAt ?? '')
    if (!s?.pr || !Number.isFinite(open)) continue
    const end = Date.parse(s.endedAt ?? '')
    out.push({ pr: s.pr, open, merged: s.state === 'merged' && Number.isFinite(end) ? end : null })
  }
  return out
}

const pct = (sorted: number[], p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null)

const SPLIT = new Set(['waiting', 'replied'])

type Wake = { at: number; from: string; name: string }
let wakeCache: { key: string; byTask: Map<string, Wake[]> } | null = null

function wakesByTask(agentDir: string): Map<string, Wake[]> {
  const file = join(agentDir, 'history', 'messages.jsonl')
  let key = ''
  try {
    const st = statSync(file)
    key = `${st.size}:${st.mtimeMs}`
  } catch {
    return new Map()
  }
  if (wakeCache?.key === key) return wakeCache.byTask
  const byTask = new Map<string, Wake[]>()
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue
    let m: { at?: string; kind?: string; from?: string; to?: string; fromName?: string | null }
    try {
      m = JSON.parse(line)
    } catch {
      continue
    }
    const at = Date.parse(m.at ?? '')
    if (!m.to || !m.from || !Number.isFinite(at) || m.kind === 'task_update' || m.kind === 'chat_update' || m.kind === 'start_task') continue
    if (!byTask.has(m.to)) byTask.set(m.to, [])
    byTask.get(m.to)!.push({ at, from: m.from, name: m.fromName || m.from.slice(0, 8) })
  }
  wakeCache = { key, byTask }
  return byTask
}

type Tally = { spans: number[]; total: number; open: number }
const tally = (): Tally => ({ spans: [], total: 0, open: 0 })

export async function dwellView(agentDir: string, days = 7, withAway = true): Promise<DwellView> {
  const now = Date.now()
  const since = now - days * DAY
  const local = shipSpans()
  const away = withAway ? ((await awayCall('ships.list', [], 15_000).catch(() => null)) as ShipSpan[] | null) : null
  const prs = new Map([...local, ...(away ?? [])].map((s) => [s.pr, s]))
  const tickets = readJson<{ tickets: Ticket[] }>(join(agentDir, 'tickets.json'))?.tickets ?? []
  const prOf = new Map(tickets.flatMap((t) => (t.chat && t.pr ? [[t.chat, t.pr.number] as const] : [])))
  const names = new Map(new ChatRegistry(agentDir).read().map((c) => [c.id, c.agentName || c.title || c.id.slice(0, 8)]))
  const wakes = wakesByTask(agentDir)
  const logStart = Math.min(...[...wakes.values()].map((w) => w[0]?.at ?? Infinity))
  const waitedOn = new Map<string, { name: string; x: Tally }>()
  const blocked = tally()
  const states = new Map<string, Tally>(DWELL_STATES.map((s) => [s.id, tally()]))
  const byCoordinator = new Map<string, Map<string, Tally>>([...SPLIT].map((s) => [s, new Map()]))
  let tasks = 0
  for (const t of readTasks(agentDir)) {
    const log = (t.log ?? []).map((l) => ({ at: Date.parse(l.at), state: l.state as string, why: l.why })).filter((l) => Number.isFinite(l.at))
    if (!log.length) continue
    const pr = prOf.get(t.id)
    const ship = pr ? prs.get(pr) : undefined
    const marks: { at: number; state: string; why?: string }[] = [...log, ...(t.seen ?? []).map((s) => ({ at: Date.parse(s), state: '@seen' })).filter((m) => Number.isFinite(m.at))]
    if (ship) marks.push({ at: ship.open, state: '@pr' })
    if (ship?.merged) marks.push({ at: ship.merged, state: '@merged' })
    marks.sort((a, b) => a.at - b.at)
    const add = (state: string, f: (x: Tally) => void) => {
      const s = states.get(state)
      if (!s) return
      f(s)
      const m = byCoordinator.get(state)
      if (!m) return
      if (!m.has(t.coordinator)) m.set(t.coordinator, tally())
      f(m.get(t.coordinator)!)
    }
    let phase: 'task' | 'pr' | 'merged' = 'task'
    let base = 'running'
    let seen = false
    let peerReopened = false
    const owner = `${names.get(t.coordinator) ?? t.coordinator.slice(0, 8)} (its coordinator)`
    const endedBy = (m: { at: number; state: string; why?: string }, from: number, reopened: boolean): [string, string] => {
      if (reopened) return ['reopened', 'Finished: closed, reopened by a peer (before #373)']
      if (m.state === 'closed') return ['closed', 'Finished: left open, closed later']
      if (m.why === 'Sent a message' || m.why?.startsWith('Reopened')) return [`coordinator:${t.coordinator}`, owner]
      if (m.state === 'running') {
        const w = (wakes.get(t.id) ?? []).filter((x) => x.at >= from && x.at <= m.at + 5000).pop()
        if (w?.from === t.coordinator) return [`coordinator:${t.coordinator}`, owner]
        if (w) {
          const name = names.get(w.from) ?? w.name
          return [`agent:${name}`, name]
        }
        return m.at < logStart ? ['early', 'Before the message log began'] : ['unlogged', 'No logged message (Owner in the task chat, an alert, a background job)']
      }
      return [`state:${m.state}`, m.state.startsWith('@') ? 'Its PR opened or merged' : `Moved to ${m.state}`]
    }
    let stayReopened = false
    const label = () => (base === 'closed' ? 'closed' : phase === 'pr' ? 'pr_open' : phase === 'merged' ? 'merged' : base === 'running' ? 'working' : base === 'waiting' && seen ? 'replied' : base)
    let cur: { state: string; at: number } | null = null
    let touched = false
    const step = (m: { at: number; state: string; why?: string }) => {
      const at = m.at
      const next = label()
      if (cur && cur.state === next) return
      if (cur && states.has(cur.state) && at >= since) {
        const c = cur
        const span = (x: Tally) => {
          x.spans.push(at - c.at)
          x.total += at - Math.max(c.at, since)
        }
        add(c.state, span)
        if (c.state === 'replied') {
          const [key, name] = endedBy(m, c.at, stayReopened)
          if (!waitedOn.has(key)) waitedOn.set(key, { name, x: tally() })
          span(waitedOn.get(key)!.x)
          if (key !== 'reopened' && key !== 'closed') span(blocked)
        }
        touched = true
      }
      if (next === 'replied') stayReopened = peerReopened
      cur = { state: next, at }
    }
    for (const m of marks) {
      if (m.state === '@pr') phase = 'pr'
      else if (m.state === '@merged') phase = 'merged'
      else if (m.state === '@seen') {
        if (base !== 'waiting') continue
        seen = true
      } else {
        if (m.state === 'running') peerReopened = base === 'closed' ? !m.why?.startsWith('Reopened') : peerReopened && m.why !== 'Sent a message'
        base = m.state
        seen = false
      }
      step(m)
    }
    const last = cur as { state: string; at: number } | null
    if (last && states.has(last.state)) {
      const open = (x: Tally) => {
        x.open++
        x.total += now - Math.max(last.at, since)
      }
      add(last.state, open)
      if (last.state === 'replied') {
        const key = stayReopened ? 'reopened' : 'open'
        if (!waitedOn.has(key)) waitedOn.set(key, { name: stayReopened ? 'Finished: closed, reopened by a peer (before #373)' : 'Still waiting now', x: tally() })
        open(waitedOn.get(key)!.x)
        if (!stayReopened) open(blocked)
      }
      touched = true
    }
    if (touched) tasks++
  }
  const stats = (x: Tally) => {
    const xs = x.spans.sort((a, b) => a - b)
    return { exits: xs.length, exitsPerDay: Math.round((xs.length / days) * 10) / 10, medianMs: pct(xs, 0.5), p90Ms: pct(xs, 0.9), totalMs: x.total, inItNow: x.open }
  }
  const rows: DwellRow[] = DWELL_STATES.map((s) => {
    const by = byCoordinator.get(s.id)
    const slowest = (a: DwellBy, b: DwellBy) => (b.p90Ms ?? 0) - (a.p90Ms ?? 0) || b.totalMs - a.totalMs
    return {
      state: s.id,
      label: s.label,
      ...stats(states.get(s.id)!),
      ...(by ? { by: [...by].map(([id, x]): DwellBy => ({ id, name: names.get(id) ?? id.slice(0, 8), ...stats(x) })).sort(slowest) } : {}),
      ...(s.id === 'replied' ? { waitedOn: [{ id: 'blocked', name: 'Blocked on a reply (all but finished tasks)', ...stats(blocked) }, ...[...waitedOn].map(([id, w]): DwellBy => ({ id, name: w.name, ...stats(w.x) })).sort(slowest)] } : {})
    }
  }).sort((a, b) => b.totalMs - a.totalMs)
  return { machine: 'task', days, since, tasks, rows, note: `From tasks.json state logs; PR open and merged from ship records (~/.neurath/ships) on this machine${away ? ' and devbox' : ' (devbox’s unreachable now, so its ships are missing)'}, matched by the ticket’s PR. A wait is on its coordinator until the coordinator’s turn that got its task-update ends; after that it waits on a reply, split by whose message ended the wait (from history/messages.jsonl), with finished tasks apart. Median and p90 over stays that ended in the window; total time includes stays still open.` }
}
