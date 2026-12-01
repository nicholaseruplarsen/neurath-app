import { appendFileSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { freemem, homedir, loadavg, totalmem } from 'node:os'
import { join } from 'node:path'
import type { JournalStat, JournalSummary as SharedSummary } from '../shared/journal'
import { topSelf, type CpuProfile } from '../shared/cpuprofile'
import { readEvents } from './events'
import { busiestPerSource, countSource, type CallSource, type SourceCounts } from '../shared/call-source'

export const JOURNAL_DIR = join(homedir(), '.neurath', 'journal')
const RAW_DAYS = 3
const SUM_DAYS = 90
const PIN_DAYS = 30
const CAP_BYTES = 50 * 1024 * 1024
const DAY_CAP_BYTES = 12 * 1024 * 1024
const APPEND_MAX = 512 * 1024
const PIN_MAX = 2 * 1024 * 1024
const AUTO_EVERY_MS = 60_000
const PIN_SPAN_MS = 30_000
const clock = (t: number): string => new Date(t).toTimeString().slice(0, 8)
const spanS = (ms: number): string => (ms >= 120_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 1000)} s`)
export const PROFILE_REQUEST = 'want-window-profile'
const AUTO_PIN_NAME = 'speed.autoPinMs'
const KIND_NAME: Record<string, string> = { c: 'a click on', k: 'the key', o: 'opening the chat from', s: 'sending from', r: 'opening the screen', e: 'Escape', m: 'the context menu on' }
const STAGE_NAME: Record<string, string> = { p: 'first paint', sh: 'screen shell', ct: 'content', tv: 'transcript', sb: 'scroll to the bottom' }

function slowInputOf(v: unknown): { t: number; k: string; a: string; s: string; ms: number; stage: string; ch?: string; what: string } | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.ms !== 'number' || typeof o.k !== 'string') return null
  const str = (x: unknown, n = 80) => String(x ?? '?').slice(0, n)
  const [k, a, s, stage] = [str(o.k, 2), str(o.a), str(o.s), str(o.stage, 4)]
  const ch = typeof o.ch === 'string' ? o.ch.slice(0, 40) : undefined
  const what = `${KIND_NAME[k] ?? k} ${a}${k === 'r' ? '' : ` on ${s}`}${ch ? ` (chat ${ch.slice(0, 8)})` : ''}`
  return { t: typeof o.t === 'number' ? o.t : Date.now(), k, a, s, ms: Math.round(o.ms), stage, ...(ch ? { ch } : {}), what }
}

export interface JournalEvent {
  t: number
  k: string
  a?: string
  s?: string
  to?: string
  ch?: string
  d?: number
  p?: number
  sh?: number
  ct?: number
  tv?: number
  sb?: number
  cf?: number
  mn?: number
  mb?: number
  c?: [string, number, number, number?][]
  lt?: [number, number, number?]
  rc?: [number, number]
  n?: number
  [key: string]: unknown
}

export const dayOf = (at: number): string => {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const RAW = /^(\d{4}-\d{2}-\d{2})\.jsonl$/
const SUM = /^(\d{4}-\d{2}-\d{2})\.sum\.json$/
const ageDays = (day: string, now: number): number => (Date.parse(dayOf(now)) - Date.parse(day)) / 86_400_000

function pct(sorted: number[], p: number): number | null {
  if (!sorted.length) return null
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]
}

export const actionOf = (e: JournalEvent): string => `${e.k}:${e.a ?? '?'}`

interface JournalSummary extends Omit<SharedSummary, 'slowest'> {
  slowest: JournalEvent[]
}

function stats(groups: Map<string, JournalEvent[]>, limit: number): JournalStat[] {
  return [...groups.entries()]
    .map(([key, list]) => {
      const ms = list.map((e) => e.d ?? 0).sort((a, b) => a - b)
      const waits = new Map<string, number>()
      for (const e of list) for (const c of e.c ?? []) waits.set(c[0], (waits.get(c[0]) ?? 0) + c[2])
      const waited = [...waits.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
      return { key, n: list.reduce((a, e) => a + (e.n ?? 1), 0), p50: pct(ms, 50), p95: pct(ms, 95), ...(waited ? { waited } : {}) }
    })
    .sort((a, b) => (b.p95 ?? 0) - (a.p95 ?? 0))
    .slice(0, limit)
}

function restartsSeen(lines: JournalEvent[]): { last: number; peak: number } | null {
  const br = lines.filter((e) => e.k === 'x' && typeof e.br === 'number').map((e) => e.br as number)
  return br.length ? { last: br[br.length - 1], peak: Math.max(...br) } : null
}

export function summarize(day: string, lines: JournalEvent[]): JournalSummary {
  const inputs = lines.filter((e) => e.k !== 'x' && e.k !== 'j' && typeof e.d === 'number')
  const byAction = new Map<string, JournalEvent[]>()
  const byScreen = new Map<string, JournalEvent[]>()
  const bySha = new Map<string, Map<string, number[]>>()
  let sha = ''
  for (const e of lines) {
    if (e.k === 'x') {
      sha = String(e.sha ?? '')
      continue
    }
    if (e.k === 'j' || typeof e.d !== 'number') continue
    const a = actionOf(e)
    byAction.set(a, [...(byAction.get(a) ?? []), e])
    const s = e.to ?? e.s ?? '?'
    byScreen.set(s, [...(byScreen.get(s) ?? []), e])
    if (sha) {
      const m = bySha.get(sha) ?? new Map<string, number[]>()
      m.set(a, [...(m.get(a) ?? []), e.d])
      bySha.set(sha, m)
    }
  }
  const top = new Set(stats(byAction, 30).map((s) => s.key))
  const shaOut: JournalSummary['bySha'] = {}
  for (const [s, m] of bySha) {
    const row: Record<string, number> = {}
    for (const [a, ms] of m) if (top.has(a)) row[a] = pct(ms.sort((x, y) => x - y), 50) ?? 0
    shaOut[s.slice(0, 12)] = row
  }
  const minutes = lines.filter((e) => e.k === 'j')
  const calls: Record<string, number> = {}
  for (const m of minutes) for (const [k, v] of Object.entries((m.bc as Record<string, [number, number]>) ?? {})) calls[k] = (calls[k] ?? 0) + v[0]
  const last = <T,>(f: (e: JournalEvent) => T | undefined): T | null => {
    for (let i = minutes.length - 1; i >= 0; i--) {
      const v = f(minutes[i])
      if (v !== undefined) return v
    }
    return null
  }
  return {
    day,
    inputs: inputs.reduce((a, e) => a + (e.n ?? 1), 0),
    actions: stats(byAction, 40),
    screens: stats(byScreen, 20),
    slowest: [...inputs].sort((a, b) => (b.d ?? 0) - (a.d ?? 0)).slice(0, 20),
    bySha: shaOut,
    jank: {
      minutes: minutes.length,
      longFrames: minutes.reduce((a, m) => a + (Number(m.lf) || 0), 0),
      blockedMs: minutes.reduce((a, m) => a + (Number(m.bl) || 0), 0),
      worstGap: minutes.reduce((a, m) => Math.max(a, Number(m.gap) || 0), 0),
      heapMb: last((m) => (typeof m.hp === 'number' ? m.hp : undefined)),
      dom: last((m) => (typeof m.dom === 'number' ? m.dom : undefined)),
      restartsPerHour: restartsSeen(lines),
      calls: Object.fromEntries(Object.entries(calls).sort((a, b) => b[1] - a[1]).slice(0, 25))
    }
  }
}

export function parseLines(text: string): JournalEvent[] {
  const out: JournalEvent[] = []
  for (const l of text.split('\n')) {
    if (!l) continue
    try {
      const e = JSON.parse(l)
      if (e && typeof e.t === 'number' && typeof e.k === 'string') out.push(e)
    } catch {}
  }
  return out
}

export function readDay(day: string, dir = JOURNAL_DIR): JournalEvent[] {
  try {
    return parseLines(readFileSync(join(dir, `${day}.jsonl`), 'utf8'))
  } catch {
    return []
  }
}

function readSummary(day: string, dir = JOURNAL_DIR): JournalSummary | null {
  try {
    return JSON.parse(readFileSync(join(dir, `${day}.sum.json`), 'utf8'))
  } catch {
    return null
  }
}

export function daySummary(day: string, dir = JOURNAL_DIR): JournalSummary | null {
  let size = -1
  try {
    size = statSync(join(dir, `${day}.jsonl`)).size
  } catch {}
  const key = `${dir}/${day}`
  const hit = summaries.get(key)
  if (hit && size >= 0 && size - hit.size < 256 * 1024 && Date.now() - hit.at < 5 * 60_000) return hit.value
  const lines = size >= 0 ? readDay(day, dir) : []
  const value = lines.length ? summarize(day, lines) : readSummary(day, dir)
  summaries.set(key, { size, at: Date.now(), value })
  return value
}
const summaries = new Map<string, { size: number; at: number; value: JournalSummary | null }>()

const files = (dir: string): { name: string; path: string; size: number; mtime: number }[] => {
  try {
    return readdirSync(dir).flatMap((name) => {
      try {
        const s = statSync(join(dir, name))
        return s.isFile() ? [{ name, path: join(dir, name), size: s.size, mtime: s.mtimeMs }] : []
      } catch {
        return []
      }
    })
  } catch {
    return []
  }
}

export function maintain(now = Date.now(), dir = JOURNAL_DIR): { bytes: number; removed: string[] } {
  const removed: string[] = []
  const drop = (path: string, name: string) => {
    try {
      unlinkSync(path)
      removed.push(name)
    } catch {}
  }
  for (const f of files(dir)) {
    const raw = f.name.match(RAW)
    if (raw && ageDays(raw[1], now) >= RAW_DAYS) {
      try {
        writeFileSync(join(dir, `${raw[1]}.sum.json`), JSON.stringify(summarize(raw[1], readDay(raw[1], dir))))
      } catch {}
      drop(f.path, f.name)
    }
    const sum = f.name.match(SUM)
    if (sum && ageDays(sum[1], now) >= SUM_DAYS) drop(f.path, f.name)
  }
  const pinDir = join(dir, 'pins')
  for (const f of files(pinDir)) if (now - f.mtime > PIN_DAYS * 86_400_000) drop(f.path, `pins/${f.name}`)
  const all = [
    ...files(dir).filter((f) => RAW.test(f.name)).sort((a, b) => a.name.localeCompare(b.name)),
    ...files(pinDir).sort((a, b) => a.mtime - b.mtime).map((f) => ({ ...f, name: `pins/${f.name}` })),
    ...files(dir).filter((f) => SUM.test(f.name)).sort((a, b) => a.name.localeCompare(b.name))
  ]
  const other = files(dir).filter((f) => !RAW.test(f.name) && !SUM.test(f.name))
  let bytes = [...all, ...other].reduce((a, f) => a + f.size, 0)
  for (const f of all) {
    if (bytes <= CAP_BYTES) break
    drop(f.path, f.name)
    bytes -= f.size
  }
  return { bytes, removed }
}

export class Journal {
  private maintainedAt = 0
  private dayFull = ''
  private calls = new Map<string, [number, number, number]>()
  private sources: SourceCounts = {}
  private agentsAt = 0
  private agents = 0
  private restarts = 0

  constructor(
    private readonly running: () => number,
    private readonly speedChat: () => Promise<string>,
    private readonly send: (chat: string, text: string) => void,
    private readonly dir = JOURNAL_DIR
  ) {}

  callDone(method: string, ms: number, source: CallSource = 'main'): void {
    this.sources = countSource(this.sources, source, method)
    const c = this.calls.get(method) ?? [0, 0, 0]
    c[0]++
    c[1] += ms
    if (ms > c[2]) c[2] = ms
    this.calls.set(method, c)
  }

  write(text: unknown): { ok: boolean; bytes: number; reason?: string } {
    if (typeof text !== 'string' || !text) return { ok: false, bytes: 0, reason: 'nothing to write' }
    if (text.length > APPEND_MAX) return { ok: false, bytes: 0, reason: `batch over ${APPEND_MAX} bytes` }
    const now = Date.now()
    const day = dayOf(now)
    if (this.dayFull === day) return { ok: false, bytes: 0, reason: 'today’s journal is full' }
    mkdirSync(this.dir, { recursive: true })
    const file = join(this.dir, `${day}.jsonl`)
    let size = 0
    try {
      size = statSync(file).size
    } catch {}
    if (size + text.length > DAY_CAP_BYTES) {
      this.dayFull = day
      appendFileSync(file, JSON.stringify({ t: now, k: 'full' }) + '\n')
      return { ok: false, bytes: 0, reason: 'today’s journal is full' }
    }
    appendFileSync(file, text.endsWith('\n') ? text : text + '\n')
    if (now - this.maintainedAt > 10 * 60_000) {
      this.maintainedAt = now
      try {
        maintain(now, this.dir)
      } catch (e) {
        console.error('journal maintain:', e)
      }
    }
    return { ok: true, bytes: text.length }
  }

  context(): { sha: string; ag: number; ld: number; fr: number; tr: number; br: number; bc: Record<string, [number, number, number]>; bs: SourceCounts } {
    const now = Date.now()
    if (now - this.agentsAt > 30_000) {
      this.agentsAt = now
      try {
        this.agents = this.running()
      } catch {}
      try {
        this.restarts = readEvents(now - 3_600_000).filter((e) => e.kind === 'backend.start').length
      } catch {}
    }
    let sha = ''
    try {
      sha = String(JSON.parse(readFileSync(join(homedir(), '.neurath', 'dev-follow.json'), 'utf8')).head ?? '').slice(0, 12)
    } catch {}
    const bc = Object.fromEntries(this.calls)
    const bs = busiestPerSource(this.sources)
    this.calls = new Map()
    this.sources = {}
    return { sha, ag: this.agents, ld: Math.round(loadavg()[0] * 100) / 100, fr: Math.round(freemem() / 1048576), tr: Math.round(totalmem() / 1048576), br: this.restarts, bc, bs }
  }

  async pin(text: unknown, note?: unknown, auto?: unknown): Promise<{ path: string; chat: string | null; capped?: string }> {
    if (typeof text !== 'string' || !text) throw new Error('nothing to pin')
    if (text.length > PIN_MAX) throw new Error(`pin over ${PIN_MAX} bytes`)
    mkdirSync(join(this.dir, 'pins'), { recursive: true })
    const slowIn = slowInputOf(auto)
    const at = new Date()
    const capFile = join(this.dir, 'pins', 'auto-last.json')
    if (slowIn) {
      const ago = at.getTime() - (slowIn.t + slowIn.ms)
      if (ago > PIN_SPAN_MS + 5_000) {
        appendFileSync(join(this.dir, 'pins', 'auto-capped.jsonl'), JSON.stringify({ ...slowIn, at: at.getTime(), stale: ago }) + '\n')
        return { path: '', chat: null, capped: `that input ended ${spanS(ago)} before the pin, outside its 30 s` }
      }
      let last = 0
      try {
        last = Number(JSON.parse(readFileSync(capFile, 'utf8')).at) || 0
      } catch {}
      if (at.getTime() - last < AUTO_EVERY_MS) {
        appendFileSync(join(this.dir, 'pins', 'auto-capped.jsonl'), JSON.stringify({ ...slowIn, at: at.getTime(), last }) + '\n')
        return { path: '', chat: null, capped: `a pin went out ${Math.round((at.getTime() - last) / 1000)} s ago; auto-pins come at most once a minute` }
      }
    }
    writeFileSync(capFile, JSON.stringify({ at: at.getTime(), ...(slowIn ?? { manual: true }) }))
    const path = join(this.dir, 'pins', `${at.toISOString().replace(/[:.]/g, '-')}${slowIn ? '-auto' : ''}.json`)
    writeFileSync(path, text)
    const events = parseLines(text)
    const cpu = await this.cpuProfile(path, at.getTime(), !!slowIn)
    const react = renderLines(events, at.getTime())
    const zone = at.toTimeString().slice(9).replace(/ \(.*\)$/, '')
    const own = slowIn && events.find((e) => e.t === slowIn.t && e.k === slowIn.k)
    const slow = events
      .filter((e) => typeof e.d === 'number' && e.k !== 'x' && e.k !== 'j')
      .sort((a, b) => (b.d ?? 0) - (a.d ?? 0))
      .slice(0, 5)
      .map((e) => `- ${clock(e.t)} ${actionOf(e)} on ${e.s ?? '?'}: ${eventLine(e)}`)
    let chat: string | null = null
    try {
      chat = await this.speedChat()
      const extra = typeof note === 'string' && note.trim() ? ` He added: "${note.trim().slice(0, 300)}"` : ''
      this.send(
        chat,
        [
          slowIn
            ? `From Neurath (the window's UI journal), not from Owner. Auto-pin: in Owner's window at ${clock(slowIn.t)}, ${slowIn.what} took ${slowIn.ms} ms to paint (to its ${STAGE_NAME[slowIn.stage] ?? slowIn.stage}), over his ${AUTO_PIN_NAME} threshold; pinned at ${clock(at.getTime())} (both Mac local time, ${zone}). He didn't press ⌘⇧L; Neurath pinned it by itself (at most one a minute).${own ? ` Its line is in the pin (t ${slowIn.t}).` : ' Its line is missing from the pin (a window from before the fix of auto-pins).'}`
            : `From Neurath (the window's UI journal), not from Owner. Owner pressed ⌘⇧L ("it lagged just now") at ${at.toTimeString().slice(0, 8)}.${extra}`,
          `The last 30 s of his window (${clock(at.getTime() - PIN_SPAN_MS)}–${clock(at.getTime())}), in full, are pinned in ${path} (format: src/backend/journal.ts).`,
          slow.length ? 'Slowest inputs in it:' : 'No input in it was timed: look at its jank lines (k:"j") and long frames.',
          ...slow,
          ...cpu,
          ...react,
          'Find what made it slow, and send Harness the fix.'
        ].join('\n')
      )
    } catch (e) {
      console.error('journal pin: telling Speed failed:', e)
    }
    return { path, chat }
  }

  private async cpuProfile(pin: string, at: number, auto = false): Promise<string[]> {
    const dir = join(this.dir, 'pins')
    if (auto)
      try {
        writeFileSync(join(dir, PROFILE_REQUEST), String(at))
      } catch {}
    const fresh = () =>
      files(dir)
        .filter((f) => f.name.startsWith('window-') && f.name.endsWith('.cpuprofile') && Math.abs(at - f.mtime) < 15_000)
        .sort((a, b) => b.mtime - a.mtime)[0]
    const sampling = process.env.NEURATH_WINDOW_PROFILER === '1'
    let f = fresh()
    for (let i = 0; !f && sampling && i < 15; i++) {
      await new Promise((r) => setTimeout(r, 200))
      f = fresh()
    }
    if (!f && auto && sampling) return ['No CPU profile with it: this Neurath release writes one only on ⌘⇧L (the first release with auto-pins writes one for them too), or the window had no focus.']
    if (!f) return [sampling ? 'No CPU profile with it: the window samples only while it has focus, and only a ⌘⇧L pressed in it writes one.' : 'No CPU profile with it: this Neurath release does not sample the window yet (the first release after 1.7.0 does).']
    const out = pin.replace(/\.json$/, '.cpuprofile')
    try {
      renameSync(f.path, out)
      const { top, busyMs, spanMs } = topSelf(JSON.parse(readFileSync(out, 'utf8')) as CpuProfile, 10)
      return [
        `CPU profile of the window's last ${Math.round(spanMs / 1000)} s: ${out} (Chrome DevTools → Performance → Load profile, or speedscope). Busy (non-idle samples) ${busyMs} ms. Top functions by self time:`,
        ...top.map((t) => `- ${t.name} ${t.selfMs} ms (${t.pct}%)${t.at ? ` ${t.at}` : ''}`)
      ]
    } catch (e) {
      return [`The window's CPU profile could not be read: ${e instanceof Error ? e.message : e}`]
    }
  }

  view(): { today: JournalSummary | null; yesterday: JournalSummary | null; bytes: number; dir: string } {
    const now = Date.now()
    const bytes = [...files(this.dir), ...files(join(this.dir, 'pins'))].reduce((a, f) => a + f.size, 0)
    return { today: daySummary(dayOf(now), this.dir), yesterday: daySummary(dayOf(now - 86_400_000), this.dir), bytes, dir: this.dir }
  }

  between(from: number, to: number): JournalEvent[] {
    const out: JournalEvent[] = []
    const days = new Set<string>([dayOf(to)])
    for (let d = from; d < to; d += 86_400_000) days.add(dayOf(d))
    for (const day of [...days].sort().slice(-4)) {
      for (const e of readDay(day, this.dir)) if (e.t >= from && e.t <= to) out.push(e)
      if (out.length > 5000) break
    }
    return out.slice(0, 5000)
  }
}

export function renderLines(events: JournalEvent[], at = Date.now()): string[] {
  const by = new Map<string, [number, number]>()
  const minutes = events.filter((e) => e.k === 'j' && e.rp)
  for (const e of minutes.length ? minutes : events)
    for (const [id, v] of Object.entries((e.rp ?? {}) as Record<string, [number, number]>)) {
      const b = by.get(id) ?? [0, 0]
      b[0] += v[0]
      b[1] += v[1]
      by.set(id, b)
    }
  const rows = [...by].sort((a, b) => b[1][1] - a[1][1]).slice(0, 10)
  if (!rows.length) return []
  const hidden = new Map<string, [number, number, number]>()
  for (const e of minutes)
    for (const [id, s] of Object.entries((e.hs ?? {}) as Record<string, number>)) {
      const [n, t] = ((e.hd ?? {}) as Record<string, [number, number]>)[id] ?? [0, 0]
      const h = hidden.get(id) ?? [0, 0, 0]
      hidden.set(id, [h[0] + n, h[1] + t, h[2] + s])
    }
  const hiddenRows = [...hidden].filter(([, [n]]) => n > 0).sort((a, b) => b[1][1] - a[1][1])
  return [
    minutes.length
      ? (() => {
          const from = Math.min(...minutes.map((m) => (typeof m.from === 'number' ? m.from : m.t - 60_000)))
          const to = Math.max(...minutes.map((m) => m.t))
          return `React render time by component (commits, ms), summed over the ${minutes.length} minute line${minutes.length === 1 ? '' : 's'} in the pin: they span ${clock(from)}–${clock(to)} (${spanS(to - from)}), not only the pin's 30 s from ${clock(at - PIN_SPAN_MS)}, and count time each screen was on view:`
        })()
      : 'React render time by component (commits, ms):',
    ...rows.map(([id, [n, t]]) => `- ${id}: ${n} commits, ${Math.round(t)} ms`),
    ...(hidden.size
      ? hiddenRows.length
        ? ['Kept screens while hidden (another screen on view), from the minute lines’ hd/hs:', ...hiddenRows.map(([id, [n, t, s]]) => `- ${id}: ${n} commits, ${Math.round(t)} ms over ${s} s hidden`)]
        : [`Kept screens while hidden: 0 commits (${[...hidden].map(([id, [, , s]]) => `${id} ${s} s`).join(', ')}).`]
      : [])
  ]
}

export function eventLine(e: JournalEvent): string {
  const stage = (k: string, label: string) => (typeof e[k] === 'number' ? `${label} ${e[k]}` : null)
  const stages = [stage('p', 'paint'), stage('sh', 'shell'), stage('ct', 'content'), stage('tv', 'transcript'), stage('sb', 'bottom'), stage('cf', 'composer')].filter(Boolean)
  const calls = [...(e.c ?? [])].sort((a, b) => b[2] - a[2]).slice(0, 3).map((c) => `${c[0]} ${c[2]} ms${c[3] ? ` (${Math.round(c[3] / 1024)} KB)` : ''}`)
  const tf = Array.isArray(e.tf) ? (e.tf as [string, number, number, number]) : null
  const extra = [tf ? `transcript fetch ${tf[0]} ${tf[2]} ms (${tf[3]} KB) from +${tf[1]} ms` : null, e.lt?.[0] ? `${e.lt[0]} long frames ${e.lt[1]} ms` : null, e.rc?.[0] ? `${e.rc[0]} React commits ${e.rc[1]} ms` : null, e.mn ? `${e.mn} messages` : null, e.n && e.n > 1 ? `×${e.n}` : null].filter(Boolean)
  return `${e.d} ms${stages.length ? `: ${stages.join(', ')}` : ''}${calls.length ? `; waited on ${calls.join(', ')}` : ''}${extra.length ? `; ${extra.join(', ')}` : ''}`
}

export function windowLines(dir = JOURNAL_DIR, now = Date.now()): string[] {
  const today = daySummary(dayOf(now), dir)
  const yesterday = daySummary(dayOf(now - 86_400_000), dir)
  const s = today ?? yesterday
  if (!s || !s.inputs) return ['Window (UI journal, ~/.neurath/journal): nothing recorded yet.']
  const before = new Map((s === today ? yesterday : null)?.actions.map((a) => [a.key, a]) ?? [])
  const trend = (a: JournalStat) => {
    const b = before.get(a.key)
    return b?.p50 != null && a.p50 != null ? ` (yesterday p50 ${b.p50})` : ''
  }
  const j = s.jank
  const shas = Object.keys(s.bySha)
  return [
    `Window (UI journal, ~/.neurath/journal, ${s.day}): ${s.inputs} inputs timed from input to the window's answer (ms).`,
    'Slowest inputs at p95 (kind:what, n, p50/p95, what it waited on longest):',
    ...s.actions.slice(0, 12).map((a) => `- ${a.key} ×${a.n} ${a.p50}/${a.p95}${a.waited ? `, waited on ${a.waited}` : ''}${trend(a)}`),
    'Slowest screens at p95:',
    ...s.screens.slice(0, 8).map((a) => `- ${a.key} ×${a.n} ${a.p50}/${a.p95}${a.waited ? `, waited on ${a.waited}` : ''}`),
    'Slowest single inputs, with stages:',
    ...s.slowest.slice(0, 8).map((e) => `- ${new Date(e.t).toTimeString().slice(0, 5)} ${actionOf(e)} on ${e.s ?? '?'}: ${eventLine(e)}`),
    `Idle jank over ${j.minutes} min: ${j.longFrames} long frames, ${Math.round(j.blockedMs / 1000)} s blocked, worst frame gap ${j.worstGap} ms; heap ${j.heapMb ?? '?'} MB, ${j.dom ?? '?'} DOM nodes. Busiest calls: ${Object.entries(j.calls).slice(0, 6).map(([k, v]) => `${k} ${v}`).join(', ')}.`,
    ...(j.restartsPerHour ? [`Backend restarts per hour as the window was tagged: ${j.restartsPerHour.last} at the last tag, ${j.restartsPerHour.peak} at most (each one empties the backend's caches).`] : []),
    ...(shas.length > 1 ? [`Dev commits seen today: ${shas.join(', ')} (journal.view's bySha has p50 per action for each).`] : [])
  ]
}
