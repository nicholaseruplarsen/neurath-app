import { execFile, spawn } from 'node:child_process'
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { ChatRegistry } from './chats'
import { dayOf, JOURNAL_DIR, parseLines, type JournalEvent } from './journal'
import { EVENTS_FILE } from './events'
import { signLine } from './signing'
import type { SentinelIncident, SentinelProbe, SentinelView } from '../shared/sentinel'
import { SENTINEL } from '../shared/sentinel'
import type { LinkPath } from '../shared/link-path'
import type { MacRouteView } from './mac-route'

const TICK_MS = 60_000
const CONFIRM_TICKS = 2
const OK_TICKS = 2
const WINDOW_QUIET_MS = 10 * 60_000
const FOLLOW_STALE_MS = 3 * 60_000
const HELD_MS = 2 * 60_000
const BEHIND_MS = 5 * 60_000
const STALL_MS = 10_000
const SLEEP_MS = 5_000
const WAKE_GRACE_MS = 5 * 60_000
const WAKE_GRACE_KEYS = new Set(['link.ssh', 'link.away', 'link.macFromAway', 'link.macRoute', 'link.devFollow'])
const SYNTHETIC_TICKS = 3
const NEURATH = join(homedir(), '.neurath')

export interface Finding {
  key: string
  cls: 'window' | 'link'
  ok: boolean
  what: string
  evidence: string[]
  files?: string[]
  instant?: boolean
}

export interface RemoteReport {
  at: string
  mac: { ok: boolean; at: string; error?: string; ms?: number }[]
  phone: { sha: string | null; built: string | null; error: string | null } | null
  macRoute?: MacRouteView | null
}

export interface SentinelDeps {
  dir: string
  cwd: string
  devDir: () => string | null
  awayHost: () => string | null
  awayHealth: () => Promise<{ ok: boolean; error?: string }>
  awayRemote: () => Promise<RemoteReport | null>
  sshAlive: (host: string) => Promise<{ ok: boolean; error?: string }>
  linkPath?: () => Promise<LinkPath | null>
  macRoute?: () => MacRouteView | null
  wake: (chat: string, text: string) => unknown
  clock?: Clock
  sleeps?: () => Promise<SleepSpan[]>
}

export interface Clock {
  mono: () => number
  wall: () => number
}

const realClock: Clock = { mono: () => Number(process.hrtime.bigint() / 1_000_000n), wall: () => Date.now() }

import { PMSET_LINE, parseSleeps, sleptWithin, keepTail, type SleepSpan } from './pmset-sleeps'
export { parseSleeps, sleptWithin, type SleepSpan }

export function wakeState(spans: SleepSpan[], now: number): { dark: boolean; wokeAt: number } {
  const last = spans.filter((x) => x.at <= now).at(-1)
  if (!last) return { dark: false, wokeAt: 0 }
  return last.until > now || last.dark ? { dark: true, wokeAt: 0 } : { dark: false, wokeAt: last.until }
}

let pmsetRead: Promise<SleepSpan[]> | null = null
let pmsetLast: SleepSpan[] = []
const readPmset = (): Promise<SleepSpan[]> =>
  new Promise((done) => {
    const p = spawn('pmset', ['-g', 'log'], { stdio: ['ignore', 'pipe', 'ignore'] })
    const kill = setTimeout(() => p.kill(), 300_000)
    let rest = ''
    let keep: string[] = []
    p.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop() ?? ''
      for (const l of lines) if (PMSET_LINE.test(l)) keep.push(l)
      if (keep.length > 4000) keep = keepTail(keep, 2000)
    })
    p.on('error', () => done(pmsetLast))
    p.on('close', () => {
      clearTimeout(kill)
      if (PMSET_LINE.test(rest)) keep.push(rest)
      done(keep.length ? (pmsetLast = parseSleeps(keepTail(keep, 2000).join('\n'))) : pmsetLast)
    })
  })

export const pmsetSleeps = (): Promise<SleepSpan[]> => {
  if (process.platform !== 'darwin') return Promise.resolve([])
  return (pmsetRead ??= readPmset().finally(() => (pmsetRead = null)))
}

const hms = (t: number) => new Date(t).toTimeString().slice(0, 8)

interface Fail {
  since: string
  n: number
  ok: number
}

interface State {
  fails: Record<string, Fail>
  open: Record<string, SentinelIncident>
  history: SentinelIncident[]
  journal: { day: string; offset: number }
  synthetic: Record<string, number>
  lastTickAt: string | null
  probes: SentinelProbe[]
}

const empty = (): State => ({ fails: {}, open: {}, history: [], journal: { day: '', offset: 0 }, synthetic: {}, lastTickAt: null, probes: [] })

const readJson = <T,>(file: string): T | null => {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return null
  }
}

const run = (cmd: string, args: string[], cwd?: string): Promise<string> =>
  new Promise((done) => execFile(cmd, args, { cwd, timeout: 10_000, encoding: 'utf8' }, (err, out) => done(err ? '' : String(out).trim())))

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

const ago = (iso: string, now = Date.now()) => {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
  return s < 120 ? `${s} s` : s < 7200 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`
}

const WINDOW_WHAT: Record<string, string> = {
  error: 'Page errors in the window',
  react: 'React errors in the window',
  overlay: 'Vite’s error overlay in the window',
  crash: 'A part of the window crashed',
  blank: 'The window is blank',
  tag: 'The window shows a live held, live clash or dev paused tag',
  sending: '“Sending…” showed longer than 0.1 s',
  slow: 'An input took over the speed.autoPinMs threshold (500 ms by default) to paint, and was auto-pinned for Speed'
}

export class Sentinel {
  private file: string
  private lock: string
  private ticking: Promise<void> | null = null
  private stall: { at: number; ms: number } | null = null
  private macSeen: RemoteReport['mac'] = []
  private slept: { at: number; ms: number; how: string } | null = null
  private wokeAt = 0
  private clock: Clock
  private lastBeat: { mono: number; wall: number } | null = null
  private gaps: Promise<void>[] = []

  constructor(private d: SentinelDeps) {
    this.file = join(d.dir, 'sentinel', 'state.json')
    this.lock = join(d.dir, 'sentinel', 'prober.pid')
    this.clock = d.clock ?? realClock
  }

  beat(last: { mono: number; wall: number }): { mono: number; wall: number } {
    const now = { mono: this.clock.mono(), wall: this.clock.wall() }
    const mono = now.mono - last.mono
    const lead = now.wall - last.wall - mono
    if (lead > SLEEP_MS) this.sleptFor(now.wall - lead - mono, lead, now.wall, 'wall clock ran ahead of the monotonic one')
    if (mono - 1000 > STALL_MS) this.gaps.push(this.classify(now.wall - mono, now.wall))
    return now
  }

  async classify(from: number, to: number): Promise<void> {
    const slept = sleptWithin(await (this.d.sleeps ?? pmsetSleeps)().catch(() => []), from, to)
    const blocked = to - from - 1000 - slept
    if (slept > SLEEP_MS) this.sleptFor(from, slept, to, 'pmset -g log')
    if (blocked > STALL_MS) this.stall = { at: from, ms: blocked }
  }

  private sleptFor(at: number, ms: number, woke: number, how: string): void {
    this.slept = this.slept ? { ...this.slept, ms: this.slept.ms + ms } : { at, ms, how }
    this.wokeAt = Math.max(this.wokeAt, woke)
  }

  async settle(): Promise<{ stall: { at: number; ms: number } | null; slept: { at: number; ms: number; how: string } | null }> {
    if (this.lastBeat) this.lastBeat = this.beat(this.lastBeat)
    await Promise.all(this.gaps.splice(0))
    const out = { stall: this.stall, slept: this.slept }
    this.stall = null
    this.slept = null
    return out
  }

  private state(): State {
    return { ...empty(), ...(readJson<State>(this.file) ?? {}) }
  }

  private write(s: State): void {
    mkdirSync(join(this.d.dir, 'sentinel'), { recursive: true })
    writeFileSync(`${this.file}.tmp`, JSON.stringify(s, null, 2))
    renameSync(`${this.file}.tmp`, this.file)
  }

  private prober(): boolean {
    const n = Number(readJson<number>(this.lock))
    if (n > 1 && n !== process.pid && alive(n)) return false
    if (n !== process.pid) {
      mkdirSync(join(this.d.dir, 'sentinel'), { recursive: true })
      writeFileSync(this.lock, String(process.pid))
    }
    return true
  }

  start(): void {
    this.lastBeat = { mono: this.clock.mono(), wall: this.clock.wall() }
    setInterval(() => (this.lastBeat = this.beat(this.lastBeat!)), 1000).unref()
    setTimeout(() => {
      if (this.prober()) this.chat()
      void this.tick()
    }, 20_000).unref()
    setInterval(() => void this.tick(), TICK_MS).unref()
  }

  startAway(): void {
    setInterval(() => void this.pingMac(), TICK_MS).unref()
  }

  private async pingMac(): Promise<void> {
    const { macCall } = await import('./control')
    const t = Date.now()
    const entry: RemoteReport['mac'][number] = { ok: true, at: new Date(t).toISOString() }
    try {
      await Promise.race([macCall('sentinel.ping', []), new Promise((_, no) => setTimeout(() => no(new Error('no answer in 15 s')), 15_000))])
      entry.ms = Date.now() - t
    } catch (e) {
      entry.ok = false
      entry.error = (e as Error).message
    }
    this.macSeen = [...this.macSeen, entry].slice(-120)
  }

  remote(): RemoteReport {
    const bundle = readJson<{ sha?: string; built?: string }>(join(NEURATH, 'phone-bundle', 'current', 'neurath-bundle.json'))
    const status = readJson<{ error?: string | null }>(join(NEURATH, 'phone-bundle', 'status.json'))
    return { at: new Date().toISOString(), mac: this.macSeen, phone: bundle || status ? { sha: bundle?.sha ?? null, built: bundle?.built ?? null, error: status?.error ?? null } : null, macRoute: this.d.macRoute?.() ?? null }
  }

  chat(): { id: string; cwd: string } {
    const registry = new ChatRegistry(this.d.dir)
    const me = registry.read().find((c) => c.scope === 'sentinel' && !c.archived)
    if (me) return { id: me.id, cwd: me.cwd ?? this.d.cwd }
    const id = randomUUID()
    registry.ensure(id)
    registry.update(id, { cwd: this.d.cwd, provider: 'claude-code', title: SENTINEL.name, agentName: SENTINEL.name, role: 'coordinator', scope: 'sentinel', roleTag: SENTINEL.role })
    return { id, cwd: this.d.cwd }
  }

  view(): SentinelView {
    const s = this.state()
    return { lastTickAt: s.lastTickAt, probes: s.probes, open: Object.values(s.open), history: s.history.slice(0, 30), chat: new ChatRegistry(this.d.dir).read().find((c) => c.scope === 'sentinel' && !c.archived)?.id ?? null }
  }

  history(opts: unknown): (SentinelIncident & { open: boolean })[] {
    const o = (opts && typeof opts === 'object' ? opts : {}) as { key?: unknown; since?: unknown; until?: unknown; evidence?: unknown; limit?: unknown }
    const s = this.state()
    const since = typeof o.since === 'string' ? Date.parse(o.since) : NaN
    const until = typeof o.until === 'string' ? Date.parse(o.until) : NaN
    const key = typeof o.key === 'string' ? o.key : null
    const all = [...Object.values(s.open).map((i) => ({ ...i, open: true })), ...s.history.map((i) => ({ ...i, open: false }))]
    return all
      .filter((i) => !key || i.key === key)
      .filter((i) => isNaN(since) || Date.parse(i.resolvedAt ?? i.lastSeen ?? i.since) >= since)
      .filter((i) => isNaN(until) || Date.parse(i.since) <= until)
      .sort((a, b) => Date.parse(b.since) - Date.parse(a.since))
      .slice(0, typeof o.limit === 'number' ? o.limit : 100)
      .map((i) => (o.evidence ? i : { ...i, evidence: [], latest: [] }))
  }

  test(cls: unknown): { key: string; note: string } {
    if (cls === 'window') {
      mkdirSync(JOURNAL_DIR, { recursive: true })
      const e = { t: Date.now(), k: 'h', a: 'error', s: 'harness', m: 'Error: Synthetic Sentinel test (sentinel.test window): no real error happened', syn: 1 }
      writeFileSync(join(JOURNAL_DIR, `${dayOf(Date.now())}.jsonl`), JSON.stringify(e) + '\n', { flag: 'a' })
      return { key: 'window.error', note: 'A synthetic page error is in today’s UI journal; the next probe (within a minute) opens an incident, and it resolves after 10 quiet minutes.' }
    }
    const key = cls === 'link' ? 'link.away' : typeof cls === 'string' && cls.startsWith('link.') ? cls : null
    if (!key) throw new Error('sentinel.test takes "window", "link" or a link probe key such as link.devFollow')
    const s = this.state()
    s.synthetic[key] = SYNTHETIC_TICKS
    this.write(s)
    return { key, note: `${key} reports a synthetic failure for the next ${SYNTHETIC_TICKS} probes, then passes again, so you see the wake and the resolved note.` }
  }

  tick(): Promise<void> {
    this.ticking ??= this.tickOnce()
      .catch((e) => console.error('sentinel:', e))
      .finally(() => (this.ticking = null))
    return this.ticking
  }

  private async tickOnce(): Promise<void> {
    if (!this.prober()) return
    const s = this.state()
    const now = Date.now()
    const findings = [...this.windowFindings(s), ...(await this.linkFindings(s))]
    for (const [key, left] of Object.entries(s.synthetic)) {
      const f = findings.find((x) => x.key === key)
      if (f) Object.assign(f, { ok: false, what: `Synthetic test: sentinel.test forced the ${key} probe to fail (really: ${f.what})`, evidence: [`synthetic: sentinel.test set ${key} to fail for ${SYNTHETIC_TICKS} probes; ${left - 1} left after this one`, ...f.evidence] })
      if (left <= 1) delete s.synthetic[key]
      else s.synthetic[key] = left - 1
    }
    const at = new Date(now).toISOString()
    const chat = () => this.chat().id
    for (const f of findings) {
      const fail = s.fails[f.key]
      const inc = s.open[f.key]
      if (!f.ok) {
        const next: Fail = fail ? { ...fail, n: fail.n + 1, ok: 0 } : { since: at, n: 1, ok: 0 }
        s.fails[f.key] = next
        if (inc) {
          inc.lastSeen = at
          inc.checks = next.n
          inc.latest = f.evidence.slice(0, 6)
          continue
        }
        if (!f.instant && next.n < CONFIRM_TICKS) continue
        const opened: SentinelIncident = { id: `${f.key}@${at}`, key: f.key, cls: f.cls, what: f.what, since: next.since, openedAt: at, lastSeen: at, checks: next.n, evidence: f.evidence.slice(0, 12), latest: [], resolvedAt: null, synthetic: f.what.startsWith('Synthetic') || f.evidence.some((e) => /synthetic/i.test(e)) }
        s.open[f.key] = opened
        this.write(s)
        await this.d.wake(chat(), await this.alertText(opened, f.files ?? []))
        continue
      }
      if (fail) {
        fail.ok++
        if (!inc && fail.ok >= OK_TICKS) delete s.fails[f.key]
      }
      const quiet = f.cls === 'window' ? now - Date.parse(inc?.lastSeen ?? at) >= WINDOW_QUIET_MS : (fail?.ok ?? OK_TICKS) >= OK_TICKS
      if (inc && quiet) {
        inc.resolvedAt = at
        delete s.open[f.key]
        delete s.fails[f.key]
        s.history = [inc, ...s.history].slice(0, 100)
        this.write(s)
        await this.d.wake(chat(), resolvedText(inc, f))
      }
    }
    s.lastTickAt = at
    s.probes = findings.map((f) => ({ key: f.key, cls: f.cls, ok: f.ok, what: f.what, failingSince: s.fails[f.key]?.since ?? null }))
    this.write(s)
  }

  private windowFindings(s: State): Finding[] {
    const day = dayOf(Date.now())
    const file = join(JOURNAL_DIR, `${day}.jsonl`)
    if (s.journal.day !== day) s.journal = { day, offset: existsSync(file) && !s.lastTickAt ? statSync(file).size : 0 }
    const events = readFrom(file, s.journal)
    const marks = events.filter((e) => e.k === 'h' && typeof e.a === 'string')
    return Object.keys(WINDOW_WHAT).map((a) => {
      const mine = marks.filter((e) => e.a === a)
      const evidence = mine.slice(-8).map((e) => `${new Date(e.t).toTimeString().slice(0, 8)} on ${e.s ?? '?'}${e.ph ? ' (phone)' : ''}: ${String(e.m ?? '').slice(0, 300)}${Array.isArray(e.f) && e.f.length ? ` [${(e.f as string[]).join(', ')}]` : ''}`)
      if (mine.length > 8) evidence.unshift(`${mine.length} marks this minute; the last 8:`)
      return { key: `window.${a}`, cls: 'window' as const, ok: !mine.length, what: WINDOW_WHAT[a], evidence, files: [...new Set(mine.flatMap((e) => (Array.isArray(e.f) ? (e.f as string[]) : [])))], instant: true }
    })
  }

  private async linkFindings(s: State): Promise<Finding[]> {
    const out: Finding[] = []
    const host = this.d.awayHost()
    const add = (key: string, ok: boolean, what: string, evidence: string[] = []) => out.push({ key: `link.${key}`, cls: 'link', ok, what, evidence })
    const { stall, slept } = await this.settle()
    const sleepNote = slept ? `the Mac slept ${Math.round(slept.ms / 1000)} s from ${hms(slept.at)} to ${hms(slept.at + slept.ms)} (${slept.how}): not counted as blocked` : null
    add('macBackend', !stall, stall ? `The Mac backend stopped answering for ${Math.round(stall.ms / 1000)} s` : slept ? `The Mac backend answers (it slept ${Math.round(slept.ms / 1000)} s from ${hms(slept.at)})` : 'The Mac backend answers', [...(stall ? [`its event loop was blocked ${Math.round(stall.ms / 1000)} s from ${hms(stall.at)} (1 s timer drift less any pmset sleep)`] : []), ...(sleepNote ? [sleepNote] : [])])
    if (host) {
      const ssh = await this.d.sshAlive(host).catch((e: Error) => ({ ok: false, error: e.message }))
      add('ssh', ssh.ok, ssh.ok ? `The ssh master to ${host} works` : `The ssh master to ${host} fails`, ssh.ok ? [] : [`ssh: ${ssh.error ?? 'no answer'}`])
      const health = await this.d.awayHealth().catch((e: Error) => ({ ok: false, error: e.message }))
      add('away', health.ok, health.ok ? `The away backend on ${host} answers` : `The away backend on ${host} doesn’t answer`, health.ok ? [] : [`away: ${health.error ?? 'no answer'}`])
      const remote = health.ok ? await this.d.awayRemote().catch(() => null) : null
      if (remote) {
        const since = Date.parse(s.lastTickAt ?? '') || Date.now() - 2 * TICK_MS
        const missed = remote.mac.filter((m) => !m.ok && Date.parse(m.at) > since)
        add('macFromAway', !missed.length, missed.length ? `The Mac backend didn’t answer ${host}’s minute ping` : `The Mac backend answers ${host}`, missed.map((m) => `${m.at.slice(11, 19)} from ${host}: ${m.error}`))
        out.push(this.phoneFinding('phoneAway', `${host}’s phone app`, remote.phone, await this.originDev()))
        const ml = remote.macRoute
        if (ml?.route) {
          const switched = ml.switches.filter((w) => Date.parse(w.at) > since).map((w) => `${w.at.slice(11, 19)} ${w.from ?? 'none'} → ${w.to}: ${w.reason}`)
          const tunnel = ml.route === 'tunnel'
          add('macRoute', !tunnel, tunnel ? `${host} reaches the Mac backend through the Cloudflare tunnel since ${ml.since?.slice(11, 19) ?? '?'}: ${ml.reason ?? ''}` : `${host} reaches the Mac backend over Tailscale${switched.length ? ` (switched ${switched.length}× since the last check)` : ''}`, [...switched, `~/.neurath/mac-route.json and mac-route.log on ${host}`])
        }
      }
      const p = this.d.linkPath ? await this.d.linkPath().catch(() => null) : null
      if (p && !p.stale && p.path) {
        const relayed = p.path === 'relay'
        add('tailscale', !relayed, relayed ? `devbox ↔ Mac goes through Tailscale’s ${p.relay ?? 'DERP'} relay, not direct: backend calls from ${host} are slow` : `devbox ↔ Mac is direct over Tailscale (${p.addr})`, relayed ? [`~/.neurath/mac-path.json on ${host}: ${JSON.stringify(p).slice(0, 400)}`, `relayed since ${p.since ?? '?'}; the live mirror on ${host} retries a direct path with tailscale ping every 5 min`] : [])
      }
    }
    const follow = readJson<{ state?: string; head?: string; at?: string }>(join(NEURATH, 'dev-follow.json'))
    const stale = !follow?.at || Date.now() - Date.parse(follow.at) > FOLLOW_STALE_MS
    const paused = !!follow?.state && /paused/i.test(follow.state)
    add('devFollow', !!follow && !stale && !paused, !follow ? 'dev-follow.json is missing: the dev preview isn’t following dev' : paused ? `Dev follow is paused: ${follow.state}` : stale ? `Dev follow hasn’t reported for ${ago(follow.at ?? new Date(0).toISOString())}` : 'Dev follow is up to date', follow ? [`~/.neurath/dev-follow.json: ${JSON.stringify(follow)}`] : [])
    const held = (readJson<{ held?: { worktree: string; branch: string; reasons: string[]; clashes?: string[]; waits?: string[]; since: string }[] }>(join(NEURATH, 'live-held.json'))?.held ?? []).filter((h) => Date.now() - Date.parse(h.since) > (h.reasons.length || h.clashes?.length ? HELD_MS : 3 * HELD_MS))
    add('liveMirror', !held.length, held.length ? `The live mirror holds back saves of ${held.map((h) => h.branch).join(', ')}` : 'The live mirror shows every save', held.flatMap((h) => [`${h.branch} (${h.worktree}) since ${h.since} (${ago(h.since)}):`, ...[...h.reasons, ...(h.waits ?? []), ...(h.clashes ?? [])].slice(0, 4).map((r) => `  • ${r.slice(0, 240)}`)]))
    const release = readJson<{ from?: string; to?: string; error?: string | null; at?: string }>(join(NEURATH, 'release-follow.json'))
    const keepDev = process.platform === 'darwin' ? await run('launchctl', ['list', 'com.neurath.keep-dev']) : 'n/a'
    const keepPid = /"PID" = (\d+)/.exec(keepDev)?.[1]
    const releaseBad = !!release?.error && Date.now() - Date.parse(release.at ?? '') < 24 * 3600_000
    const keepBad = process.platform === 'darwin' && !keepPid
    add('releaseFollow', !releaseBad && !keepBad, keepBad ? 'keep-dev (which runs the release auto-switch) isn’t running' : releaseBad ? `The release auto-switch failed: ${release!.error}` : 'The release auto-switch is fine', [...(release ? [`~/.neurath/release-follow.json: ${JSON.stringify(release)}`] : []), ...(keepBad ? [`launchctl list com.neurath.keep-dev: ${keepDev.slice(0, 200) || 'not loaded'}`] : [])])
    const origin = await this.originDev()
    if (origin && follow?.head) {
      const behind = !origin.sha.startsWith(follow.head) && Date.now() - origin.at > BEHIND_MS
      add('windowDev', !behind, behind ? `The window serves dev at ${follow.head}, not origin/dev’s head ${origin.sha.slice(0, 9)}` : 'The window serves origin/dev’s head', behind ? [`origin/dev ${origin.sha.slice(0, 9)} committed ${ago(new Date(origin.at).toISOString())} ago; dev checkout at ${follow.head}`] : [])
    }
    out.push(windowRetry(Math.max(Date.parse(s.lastTickAt ?? '') || 0, Date.now() - 10 * TICK_MS)))
    const bundle = readJson<{ sha?: string; built?: string }>(join(NEURATH, 'phone-bundle', 'current', 'neurath-bundle.json'))
    const status = readJson<{ error?: string | null }>(join(NEURATH, 'phone-bundle', 'status.json'))
    if (bundle || status) out.push(this.phoneFinding('phone', 'the Mac’s phone app', { sha: bundle?.sha ?? null, built: bundle?.built ?? null, error: status?.error ?? null }, origin))
    const graced = out.filter((f) => !f.ok && WAKE_GRACE_KEYS.has(f.key) && !s.open[f.key])
    if (graced.length) {
      const now = this.clock.wall()
      const pm = wakeState(await (this.d.sleeps ?? pmsetSleeps)().catch(() => []), now)
      const wokeAt = Math.max(this.wokeAt, pm.wokeAt)
      const left = WAKE_GRACE_MS - (now - wokeAt)
      if (pm.dark || (wokeAt && left > 0))
        for (const f of graced)
          Object.assign(f, pm.dark
            ? { ok: true, what: `${f.what} (not counted: the Mac is asleep or in DarkWake)`, evidence: ['pmset -g log: no full Wake since the last Sleep/DarkWake; link failures then don’t count', ...f.evidence] }
            : { ok: true, what: `${f.what} (not counted: the Mac woke at ${hms(wokeAt)}, ${Math.round(left / 1000)} s of wake grace left)`, evidence: [`woke from sleep at ${hms(wokeAt)}; failures within ${WAKE_GRACE_MS / 60_000} min of a wake don’t count`, ...f.evidence] })
    }
    return out
  }

  private phoneFinding(key: string, label: string, p: RemoteReport['phone'], origin: { sha: string; at: number } | null): Finding {
    const behind = !!origin && !!p?.sha && !origin.sha.startsWith(p.sha.slice(0, 7)) && !p.sha.startsWith(origin.sha.slice(0, 7)) && Date.now() - origin.at > BEHIND_MS
    const ok = !!p && !p.error && !behind
    return { key: `link.${key}`, cls: 'link', ok, what: !p ? `${label} has no bundle` : p.error ? `${label} failed to build: ${p.error.slice(0, 160)}` : behind ? `${label} serves ${p.sha?.slice(0, 9)}, not origin/dev’s head ${origin!.sha.slice(0, 9)}` : `${label} serves origin/dev’s head`, evidence: ok ? [] : [`bundle ${JSON.stringify(p)}`, ...(origin ? [`origin/dev ${origin.sha.slice(0, 9)}, committed ${ago(new Date(origin.at).toISOString())} ago`] : [])] }
  }

  private async originDev(): Promise<{ sha: string; at: number } | null> {
    const dev = this.d.devDir()
    if (!dev) return null
    const out = await run('git', ['-C', dev, 'log', '-1', '--format=%H %ct', 'origin/dev'])
    const [sha, ct] = out.split(' ')
    return sha ? { sha, at: Number(ct) * 1000 } : null
  }

  private async alertText(inc: SentinelIncident, files: string[]): Promise<string> {
    const dev = this.d.devDir()
    const merges = dev ? await run('git', ['-C', dev, 'log', '--first-parent', '--since=90 minutes ago', '-n', '8', '--format=%h %cr %s', 'origin/dev']) : ''
    const saves = dev ? savesOf(dev, files) : []
    return [
      '<sentinel-alert>',
      `${signLine('Neurath (Sentinel’s minute probes)')} One wake per incident; a resolved note follows when the probe passes again.`,
      '',
      `**${inc.what}**${inc.synthetic ? ' (synthetic test: diagnose it as a drill, change nothing, and tell Harness it was a drill)' : ''}`,
      `Probe ${inc.key} (${inc.cls}), failing since ${inc.since} (${inc.checks} check${inc.checks === 1 ? '' : 's'}); incident ${inc.id}.`,
      '',
      'Evidence:',
      ...inc.evidence.map((e) => `- ${e}`),
      '',
      'Merges to dev in the last 90 minutes (newest first):',
      ...(merges ? merges.split('\n').map((l) => `- ${l}`) : ['- none']),
      '',
      files.length ? `Who saved the files named above into the window (live mirror):` : 'Saves the live mirror holds in the window now (file ← task worktree):',
      ...(saves.length ? saves.map((l) => `- ${l}`) : ['- none']),
      '</sentinel-alert>'
    ].join('\n')
  }
}

function windowRetry(since: number): Finding {
  const events = tailEvents(EVENTS_FILE, 256 << 10)
  const retry = events.filter((e) => e.ts > since && e.kind === 'window.backend' && typeof e.reason === 'string' && e.reason.includes('the window shows Retry'))
  const line = (e: { ts: number; kind: string; [k: string]: unknown }) => `${new Date(e.ts).toTimeString().slice(0, 8)} ${e.kind}: ${JSON.stringify(Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'ts' && k !== 'kind'))).slice(0, 300)}`
  const evidence = retry.flatMap((r) => {
    const move = events.filter((e) => e.kind === 'window.move' && e.ts - r.ts < 5_000 && r.ts - e.ts < 5 * 60_000).slice(-1)
    return [...move, r].sort((a, b) => a.ts - b.ts).map(line)
  })
  return { key: 'link.windowRetry', cls: 'link', ok: !retry.length, what: retry.length ? 'The window shows the “Dev isn’t running” Retry page' : 'The window hasn’t fallen to the Retry page', evidence, instant: true }
}

function tailEvents(file: string, bytes: number): { ts: number; kind: string; [k: string]: unknown }[] {
  let text = ''
  try {
    const fd = openSync(file, 'r')
    try {
      const size = fstatSync(fd).size
      const len = Math.min(size, bytes)
      const buf = Buffer.alloc(len)
      readSync(fd, buf, 0, len, size - len)
      text = buf.toString('utf8')
    } finally {
      closeSync(fd)
    }
  } catch {
    return []
  }
  return text.split('\n').flatMap((l) => {
    try {
      const e = JSON.parse(l)
      return typeof e?.ts === 'number' && typeof e.kind === 'string' ? [e] : []
    } catch {
      return []
    }
  })
}

function resolvedText(inc: SentinelIncident, f: Finding): string {
  return [
    '<sentinel-resolved>',
    `${signLine('Neurath (Sentinel’s minute probes)')} Incident ${inc.id} resolved at ${inc.resolvedAt} after ${ago(inc.openedAt, Date.parse(inc.resolvedAt!))}: ${inc.what}. Now: ${f.cls === 'window' ? 'no new marks for 10 minutes' : f.what}.`,
    'If you told Harness about it, tell it in one line that it cleared and what fixed it; otherwise end your turn in one line.',
    '</sentinel-resolved>'
  ].join('\n')
}

function savesOf(dev: string, files: string[]): string[] {
  let manifest: Record<string, string> = {}
  try {
    const gitDir = readFileSync(join(dev, '.git'), 'utf8').match(/gitdir: (.+)/)?.[1]?.trim()
    manifest = readJson<{ files?: Record<string, string> }>(join(gitDir ?? join(dev, '.git'), 'neurath-live.json'))?.files ?? {}
  } catch {}
  const task = (w: string) => w.split('/').pop() ?? w
  const pick = files.length ? files.map((f) => [f, manifest[f]] as const) : Object.entries(manifest).filter(([, w]) => !/merged/i.test(w)).slice(0, 12)
  return pick.map(([f, w]) => (w ? `${f} ← ${task(w)} (${w})` : `${f}: not a mirrored save, so it is dev’s own (see the merges)`))
}

function readFrom(file: string, at: { offset: number }): JournalEvent[] {
  let fd: number
  try {
    fd = openSync(file, 'r')
  } catch {
    return []
  }
  try {
    const size = fstatSync(fd).size
    if (size < at.offset) at.offset = 0
    const len = Math.min(size - at.offset, 4 << 20)
    if (len <= 0) return []
    const buf = Buffer.alloc(len)
    readSync(fd, buf, 0, len, size - len)
    at.offset = size
    return parseLines(buf.toString('utf8'))
  } finally {
    closeSync(fd)
  }
}
