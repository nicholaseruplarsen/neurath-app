import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readEvents, type NeurathEvent } from './events'
import { readTasks } from './tickets'
import { MACHINES, type MachineId, type MachineStats, type MachinesView } from '../shared/machines'

type Move = { entity: string; ts: number; from: string | null; to: string; why: string; refused?: string; who?: string }

const neurath = () => join(homedir(), '.neurath')
const readJson = <T,>(f: string): T | null => {
  try {
    return JSON.parse(readFileSync(f, 'utf8')) as T
  } catch {
    return null
  }
}
const alive = (pid: number) => {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}
const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}
const ms = (n: number | null) => (n === null ? '–' : n < 1000 ? `${n} ms` : n < 60_000 ? `${(n / 1000).toFixed(1)} s` : n < 3_600_000 ? `${Math.round(n / 60_000)} min` : `${(n / 3_600_000).toFixed(1)} h`)

function blank(id: MachineId, logged: boolean): MachineStats {
  const spec = MACHINES.find((m) => m.id === id)!
  return { id, logged, edges: {}, states: Object.fromEntries(spec.states.map((s) => [s.id, { now: null, entered: 0, medianMs: null, totalMs: 0 }])), facts: [], recent: [] }
}

function tally(stats: MachineStats, moves: Move[]): void {
  const last = new Map<string, { state: string; ts: number }>()
  const dwell = new Map<string, number[]>()
  for (const m of moves.sort((a, b) => a.ts - b.ts)) {
    const key = `${m.from ?? ''}>${m.to}`
    const e = (stats.edges[key] ??= { count: 0, refused: 0 })
    if (m.refused) {
      e.refused++
      continue
    }
    e.count++
    const was = last.get(m.entity)
    if (was && m.from && was.state === m.from && stats.states[m.from]) (dwell.get(m.from) ?? dwell.set(m.from, []).get(m.from)!).push(m.ts - was.ts)
    if (stats.states[m.to]) stats.states[m.to].entered++
    last.set(m.entity, { state: m.to, ts: m.ts })
  }
  for (const [state, xs] of dwell) {
    stats.states[state].medianMs = median(xs)
    stats.states[state].totalMs = xs.reduce((a, b) => a + b, 0)
  }
  stats.recent = moves
    .slice(-30)
    .reverse()
    .map(({ ts, from, to, why, refused, who }) => ({ ts, from, to, why, ...(refused ? { refused } : {}), ...(who ? { who } : {}) }))
}

function task(events: NeurathEvent[], agentDir: string): MachineStats {
  const s = blank('task', true)
  const moves: Move[] = events
    .filter((e) => e.kind === 'task' && typeof e.to === 'string')
    .map((e) => ({ entity: String(e.task), ts: e.ts, from: (e.from as string | null) ?? null, to: e.to as string, why: `${e.event}: ${e.cause ?? ''}`, ...(e.refused ? { refused: String(e.refused) } : {}), who: e.actor as string | undefined }))
  tally(s, moves)
  for (const t of readTasks(agentDir)) if (s.states[t.state]) s.states[t.state].now = (s.states[t.state].now ?? 0) + 1
  for (const st of Object.values(s.states)) st.now ??= 0
  const refused = moves.filter((m) => m.refused).length
  s.facts.push({ label: 'Refused moves', value: String(refused), about: 'Moves the table didn’t allow, dropped instead of forced (a late turn of a closed task, say).' })
  return s
}

function window(events: NeurathEvent[]): MachineStats {
  const s = blank('window', true)
  const moves: Move[] = events
    .filter((e) => (e.kind === 'window.move' || e.kind === 'window.refused') && typeof e.to === 'string')
    .map((e) => ({ entity: 'window', ts: e.ts, from: (e.from as string) ?? null, to: e.to as string, why: String(e.reason ?? ''), ...(e.kind === 'window.refused' ? { refused: String(e.why ?? 'refused') } : {}), who: e.pid ? `pid ${e.pid}` : undefined }))
  tally(s, moves)
  const w = readJson<{ state: string; pid?: number }>(join(neurath(), 'window-state.json'))
  const now = w ? (w.state !== 'stopped' && !alive(w.pid ?? 0) ? 'stopped' : w.state) : null
  for (const [id, st] of Object.entries(s.states)) st.now = now ? (id === now ? 1 : 0) : null
  const count = (k: string) => events.filter((e) => e.kind === k).length
  s.facts.push(
    { label: 'Fallbacks to the release', value: String(count('window.fallback')), about: 'Times the window ran the release’s backend instead of dev’s.' },
    { label: 'Forced takeovers', value: String(count('window.forced')), about: 'Restarts where the old preview didn’t hand over and its successor ended it.' },
    { label: 'Live-mirror holds', value: String(count('live.held')), about: 'Times a task’s saves were held back from your window (each with its reason in events.jsonl).' },
    { label: 'Mirror batches', value: String(count('live.batch')), about: 'Batches of task saves copied into your window: each one hot-reloads it.' }
  )
  return s
}

function session(events: NeurathEvent[], agentDir: string): MachineStats {
  const s = blank('session', true)
  const moves: Move[] = []
  for (const e of events) {
    if (e.kind === 'runner.start') moves.push({ entity: String(e.chat), ts: e.ts, from: 'none', to: 'busy', why: 'runner started' })
    else if (e.kind === 'runner.leave') moves.push({ entity: String(e.chat), ts: e.ts, from: 'idle', to: 'none', why: `runner left: ${e.why ?? ''}` })
  }
  tally(s, moves)
  const started = new Map<string, number>()
  const lifetimes: number[] = []
  for (const m of moves) {
    if (m.to === 'busy') started.set(m.entity, m.ts)
    else if (started.has(m.entity)) lifetimes.push(m.ts - started.get(m.entity)!)
  }
  const holder = Number(readJson<number>(join(agentDir, 'home-hold.pid')) ?? 0)
  const counts = { none: 0, busy: 0, idle: 0, held: 0 }
  let lanes: string[] = []
  try {
    lanes = readdirSync(join(agentDir, 'lanes'))
  } catch {}
  for (const chat of lanes) {
    const dir = join(agentDir, 'lanes', chat)
    const pid = Number(readJson<number>(join(dir, 'runner.pid')) ?? 0)
    if (holder && pid === holder) counts.held++
    else if (!alive(pid)) counts.none++
    else if (existsSync(join(dir, 'idle'))) counts.idle++
    else counts.busy++
  }
  for (const [id, n] of Object.entries(counts)) s.states[id].now = n
  s.facts.push(
    { label: 'Runners started', value: String(moves.filter((m) => m.to === 'busy').length), about: 'Each start spawns a ~100 MB runner and a Claude Code.' },
    { label: 'Median runner lifetime', value: ms(median(lifetimes)), about: 'From a runner’s start to its leaving, per chat.' },
    { label: 'Backend starts', value: String(events.filter((e) => e.kind === 'backend.start').length), about: 'Each one reloads every runner’s view of the backend and costs a burst of CPU.' },
    { label: 'Not logged yet', value: 'turn start/end, kills', about: 'Only runner starts and leaves are in events.jsonl, so Busy → Idle and kills show no counts.' }
  )
  return s
}

function ship(since: number): MachineStats {
  const s = blank('ship', true)
  const dir = join(neurath(), 'ships')
  type Ship = { pr?: number; title?: string; state?: string; attempts?: number; ms?: number; startedAt?: string; endedAt?: string; steps?: Record<string, number> }
  let ships: Ship[] = []
  try {
    ships = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => readJson<Ship>(join(dir, f)))
      .filter((x): x is Ship => !!x && Date.parse(x.startedAt ?? '') >= since)
  } catch {}
  const add = (key: string, n: number) => ((s.edges[key] ??= { count: 0, refused: 0 }).count += n)
  const step = (names: string[]) => ships.map((x) => names.reduce((a, n) => a + (x.steps?.[n] ?? 0), 0)).filter((n) => n > 0)
  const merged = ships.filter((x) => x.state === 'merged')
  add('branch>rebased', ships.length)
  add('rebased>checked', ships.filter((x) => x.state !== 'failed').length)
  add('checked>branch', ships.filter((x) => x.state === 'failed').length)
  add('checked>squashed', merged.length)
  add('squashed>merged', merged.length)
  add('squashed>rebased', ships.reduce((a, x) => a + Math.max(0, (x.attempts ?? 1) - 1), 0))
  const put = (state: string, xs: number[], entered: number) => Object.assign(s.states[state], { medianMs: median(xs), totalMs: xs.reduce((a, b) => a + b, 0), entered })
  put('branch', step(['rebase', 'lockWait']), ships.length)
  put('rebased', step(['typecheck', 'checks']), ships.length)
  put('checked', step(['pr', 'prWait']), merged.length)
  put('squashed', step(['push', 'merge']), merged.length)
  s.states.merged.entered = merged.length
  s.recent = ships
    .sort((a, b) => Date.parse(b.startedAt ?? '') - Date.parse(a.startedAt ?? ''))
    .slice(0, 30)
    .map((x) => ({ ts: Date.parse(x.endedAt ?? x.startedAt ?? ''), from: 'branch', to: x.state === 'merged' ? 'merged' : 'branch', why: `#${x.pr ?? '?'} ${x.title ?? ''} (${ms(x.ms ?? null)}${(x.attempts ?? 1) > 1 ? `, ${x.attempts} attempts` : ''})`, ...(x.state !== 'merged' ? { refused: x.state ?? 'not merged' } : {}) }))
  s.facts.push(
    { label: 'Ships from this machine', value: String(ships.length), about: 'Ships run on devbox are counted on devbox, not here.' },
    { label: 'Median ship', value: ms(median(ships.map((x) => x.ms ?? 0).filter(Boolean))), about: 'From start to merged, all steps.' },
    { label: 'Silent reverts found', value: '3', about: 'By the audit’s scan of 400 dev commits (#337, #329, #328); not measured live.' }
  )
  return s
}

function tunnel(): MachineStats {
  const s = blank('tunnel', false)
  s.facts.push({ label: 'Not logged yet', value: '–', about: 'Tunnel and token changes aren’t in events.jsonl yet, so this one shows its shape only.' })
  return s
}

export function machinesView(agentDir: string, periodMs = 24 * 3_600_000): MachinesView {
  const since = Date.now() - Math.max(60_000, Math.min(periodMs, 30 * 24 * 3_600_000))
  const events = readEvents(since)
  return { since, machines: [session(events, agentDir), task(events, agentDir), window(events), ship(since), tunnel()] }
}
