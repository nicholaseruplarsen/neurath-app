import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { JUDGES } from '../shared/judge'
import { median } from '../shared/stats'
import { ChatRegistry } from './chats'
import { signLine } from './signing'
import { readTasks } from './tickets'
import { LeanLedgerReader, shipping, type ChatKind, type ChatTokens, type LeanSources } from './lean-ledger'
import { dayOf, topBash } from '../shared/bash-stats'
import { execFile } from 'node:child_process'
import { duplicateSection, type PrInfo } from './lean-dupes'

export const LEAN_MAX_RUNNING = 2
export const LEAN_GOAL = 'Agents get the same work done with fewer tokens, model calls and samples, and no chat pays twice for the same read.'

const HOUR = 3600_000
const DAY = 24 * HOUR
const WINDOW_MS = 14 * DAY
const REFRESH_MS = 10 * 60_000
const LOOP_MS = 6 * HOUR
const BASELINE_N = 80
const BASELINE = { pr: 614, at: '2026-11-16T09:34:53Z' }

export interface LeanSummary {
  n: number
  calls: number | null
  peak: number | null
  read: number | null
  output: number | null
  readP90: number | null
  readPerPr: number | null
  perMergedTask: number | null
  mergedTasks: number
}

export const PER_MERGED_TASK_BASELINE = 8_660_000
const ROLLOVER_AT = Date.parse('2026-11-18T01:00:00Z')

export interface LeanView {
  at: string | null
  chats: number
  baseline: LeanSummary
  since: LeanSummary
  day: LeanSummary
  perMergedTask: { baseline: number; before: LeanSummary; since: LeanSummary; week: LeanSummary }
  loop: { on: boolean; lastAt: string | null; nextAt: string | null; loops: number }
  chat: string | null
}

const p90 = (xs: number[]): number | null => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.ceil(0.9 * s.length) - 1)]
}

function summary(cs: ChatTokens[]): LeanSummary {
  const prs = cs.reduce((n, c) => n + c.prs.length, 0)
  const read = cs.reduce((n, c) => n + c.read, 0)
  return {
    n: cs.length,
    calls: median(cs.map((c) => c.calls)),
    peak: median(cs.map((c) => c.peak)),
    read: median(cs.map((c) => c.read)),
    output: median(cs.map((c) => c.output)),
    readP90: p90(cs.map((c) => c.read)),
    readPerPr: prs ? Math.round(read / prs) : null,
    perMergedTask: median(cs.filter((c) => c.prs.length).map((c) => c.read)),
    mergedTasks: cs.filter((c) => c.prs.length).length
  }
}

function perMergedTask(chats: ChatTokens[], now: number): { before: LeanSummary; since: LeanSummary; week: LeanSummary } {
  const tasks = chats.filter((c) => c.kind === 'task' && c.prs.length)
  return {
    before: summary(tasks.filter((c) => Date.parse(c.startedAt) < ROLLOVER_AT)),
    since: summary(tasks.filter((c) => Date.parse(c.startedAt) >= ROLLOVER_AT)),
    week: summary(tasks.filter((c) => now - Date.parse(c.endedAt) < 7 * DAY))
  }
}

const k = (n: number | null) => (n === null ? 'n/a' : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n)))
const kb = (n: number | null) => (n === null ? 'n/a' : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`)
const day = (iso: string) => iso.slice(0, 10)

const METRICS: [string, (c: ChatTokens) => number | null, (n: number | null) => string][] = [
  ['model calls', (c) => c.calls, k],
  ['peak context', (c) => c.peak, k],
  ['context read', (c) => c.read, k],
  ['output tokens', (c) => c.output, k],
  ['tool calls before first edit', (c) => c.callsBeforeEdit, k],
  ['ships', (c) => c.ships, k],
  ['.c2p reads', (c) => c.c2pReads, k],
  ['.c2p bytes', (c) => c.c2pBytes, kb],
  ['image reads', (c) => c.imageReads, k],
  ['image bytes', (c) => c.imageBytes, kb],
  ['repeat image reads', (c) => c.imageRepeats, k],
  ['repeat file reads', (c) => c.repeatReads, k]
]

function table(cols: [string, ChatTokens[]][]): string[] {
  const vals = (cs: ChatTokens[], f: (c: ChatTokens) => number | null) => cs.map(f).filter((v): v is number => v !== null)
  const out = [`| per shipping chat | ${cols.map(([h, cs]) => `${h} (n=${cs.length}) median / p90`).join(' | ')} |`, `|---|${cols.map(() => '---').join('|')}|`]
  for (const [name, f, show] of METRICS) out.push(`| ${name} | ${cols.map(([, cs]) => `${show(median(vals(cs, f)))} / ${show(p90(vals(cs, f)))}`).join(' | ')} |`)
  out.push(`| context read per merged PR | ${cols.map(([, cs]) => k(summary(cs).readPerPr)).join(' | ')} |`)
  out.push(`| tokens per merged task (median read) | ${cols.map(([, cs]) => k(summary(cs).perMergedTask)).join(' | ')} |`)
  return out
}

export function leanDigest(chats: ChatTokens[], own: { id: string; title: string; state: string; createdAt: string }[], now = Date.now(), dup: { briefs: Record<string, string>; prs: Record<number, PrInfo> } = { briefs: {}, prs: {} }): string {
  const cut = baselineAt(chats)
  const ship = chats.filter(shipping)
  const before = ship.filter((c) => Date.parse(c.endedAt) <= cut).slice(-BASELINE_N)
  const after = ship.filter((c) => Date.parse(c.startedAt) >= cut)
  const last = ship.filter((c) => now - Date.parse(c.endedAt) < DAY)
  const lines: string[] = [
    `Window: the last ${WINDOW_MS / DAY} days, ${chats.length} chats Neurath manages (${chats.filter((c) => c.host === 'devbox').length} on devbox, the rest on the Mac); ${ship.length} shipping task chats (ran \`npm run ship\` and made an Edit). Tokens are per model call, deduplicated by message.id; context read = input + cache writes + cache reads of every call.`,
    '',
    `## Shipping task chats: baseline (the ${BASELINE_N} before #${BASELINE.pr} merged, ${new Date(cut).toISOString().slice(0, 16)}Z) vs since, and the last 24 h`,
    ...table([['baseline', before], [`since #${BASELINE.pr}`, after], ['last 24 h', last]])
  ]
  const s0 = summary(before)
  const s1 = summary(last.length >= 5 ? last : after)
  const flags: string[] = []
  for (const [name, a, b] of [['model calls', s0.calls, s1.calls], ['context read', s0.read, s1.read], ['peak context', s0.peak, s1.peak], ['output tokens', s0.output, s1.output]] as const)
    if (a && b && b > a * 1.15) flags.push(`- REGRESSION ${name}: median ${k(b)} vs baseline ${k(a)} (+${Math.round((100 * (b - a)) / a)}%)`)
  lines.push('', '## Flags (median more than 15% over baseline)', ...(flags.length ? flags : ['- none']))

  const m = perMergedTask(chats, now)
  const vs = (s: LeanSummary) => (s.perMergedTask === null ? '' : ` (${s.perMergedTask <= PER_MERGED_TASK_BASELINE ? '' : '+'}${Math.round((100 * (s.perMergedTask - PER_MERGED_TASK_BASELINE)) / PER_MERGED_TASK_BASELINE)}% vs baseline)`)
  lines.push(
    '',
    `## Tokens per merged task: median context read of a task chat that merged a PR (baseline ${k(PER_MERGED_TASK_BASELINE)}; send_to_task rolls a merged task's next ask over to a fresh task since ${new Date(ROLLOVER_AT).toISOString().slice(0, 16)}Z)`,
    `- before rollover: ${k(m.before.perMergedTask)} over ${m.before.mergedTasks} tasks${vs(m.before)}`,
    `- since rollover: ${k(m.since.perMergedTask)} over ${m.since.mergedTasks} tasks${vs(m.since)}${m.since.mergedTasks < 10 ? '; too few to judge' : ''}`,
    `- last 7 days: ${k(m.week.perMergedTask)} over ${m.week.mergedTasks} tasks${vs(m.week)}`
  )

  lines.push('', '## By day (shipping chats by the day they ended): n, median calls, median read, median peak, read per merged PR')
  const days = [...new Set(ship.map((c) => day(c.endedAt)))].sort().slice(-14)
  for (const d of days) {
    const s = summary(ship.filter((c) => day(c.endedAt) === d))
    lines.push(`- ${d}: ${s.n} chats, ${k(s.calls)} calls, ${k(s.read)} read, ${k(s.peak)} peak, ${k(s.readPerPr)} per PR`)
  }

  const spend = (kind: ChatKind, since: number) => chats.filter((c) => c.kind === kind && Date.parse(c.endedAt) >= since)
  lines.push('', '## Coordinator and orchestrator chats (whole transcript; last 7 days): calls, read, output, peak')
  for (const kind of ['coordinator', 'orchestrator'] as const) {
    const cs = spend(kind, now - 7 * DAY).sort((a, b) => b.read - a.read)
    lines.push(`- all ${kind}s: ${cs.length} chats, ${k(cs.reduce((n, c) => n + c.calls, 0))} calls, ${k(cs.reduce((n, c) => n + c.read, 0))} read, ${k(cs.reduce((n, c) => n + c.output, 0))} output`)
    for (const c of cs.slice(0, 6)) lines.push(`  - ${c.title} (${c.id.slice(0, 8)}, ${c.host}): ${k(c.calls)} calls, ${k(c.read)} read, ${k(c.output)} out, peak ${k(c.peak)}`)
  }

  const week = ship.filter((c) => now - Date.parse(c.endedAt) < 7 * DAY)
  lines.push('', '## Costliest shipping chats, last 7 days: read, calls, peak, ships, PRs, repeat reads, images')
  for (const c of [...week].sort((a, b) => b.read - a.read).slice(0, 10))
    lines.push(`- ${k(c.read)} ${c.title.slice(0, 70)} (${c.id.slice(0, 8)}, ${c.host}): ${c.calls} calls, peak ${k(c.peak)}, ${c.ships} ships, PRs ${c.prs.map((p) => `#${p.number}`).join(' ') || 'none'}, ${c.repeatReads} repeat reads, ${c.imageReads} images (${kb(c.imageBytes)})`)
  const multi = week.filter((c) => c.ships >= 3)
  lines.push('', `Chats that ran ship 3 or more times (last 7 days): ${multi.length} of ${week.length}; median read ${k(median(multi.map((c) => c.read)))} vs ${k(median(week.filter((c) => c.ships < 3).map((c) => c.read)))} for the rest.`)

  const files = new Map<string, { reads: number; chats: number }>()
  for (const c of week)
    for (const [f, n] of Object.entries(c.files)) {
      const x = files.get(f) ?? { reads: 0, chats: 0 }
      x.reads += n
      x.chats++
      files.set(f, x)
    }
  lines.push('', '## Files read most across shipping chats, last 7 days: reads, chats (.c2p are context packs)')
  for (const [f, x] of [...files.entries()].sort((a, b) => b[1].reads - a[1].reads).slice(0, 15)) lines.push(`- ${x.reads} reads in ${x.chats} chats: ${f}`)

  lines.push('', ...bashSection(chats, week, now))

  lines.push('', ...duplicateSection(chats, dup.briefs, dup.prs, now))

  lines.push('', '## Your fix tasks: shipping chats before each fix merged (7 days) vs after it, excluding your own tasks')
  const mine = new Set(own.map((t) => t.id))
  const others = ship.filter((c) => !mine.has(c.id))
  if (!own.length) lines.push('- none yet')
  for (const t of own) {
    const pr = chats.find((c) => c.id === t.id)?.prs.sort((a, b) => a.at.localeCompare(b.at))[0]
    if (!pr) {
      lines.push(`- "${t.title}" (${t.id.slice(0, 8)}, ${t.state}, started ${t.createdAt.slice(0, 16)}): no merged PR seen yet`)
      continue
    }
    const at = Date.parse(pr.at)
    const b = summary(others.filter((c) => Date.parse(c.endedAt) <= at && at - Date.parse(c.endedAt) < 7 * DAY))
    const a = summary(others.filter((c) => Date.parse(c.startedAt) >= at))
    lines.push(`- "${t.title}" #${pr.number} merged ${pr.at.slice(0, 16)}: calls ${k(b.calls)} → ${k(a.calls)}, read ${k(b.read)} → ${k(a.read)}, peak ${k(b.peak)} → ${k(a.peak)}, per PR ${k(b.readPerPr)} → ${k(a.readPerPr)} (n ${b.n} → ${a.n}${a.n < 10 ? '; too few after to judge' : ''})`)
  }
  return lines.join('\n')
}

const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : 'n/a')

export function bashSection(chats: ChatTokens[], week: ChatTokens[], now: number): string[] {
  const top = topBash(chats.map((c) => c.bash).filter(Boolean), dayOf(now - 7 * DAY), 20)
  const out = [
    `## Top Bash commands, last 7 days (UTC days), all ${chats.length} chats: ${k(top.calls)} calls, ${k(top.failures)} failed. Prefix = a leading \`cd X &&\` dropped, first 2 words (3 for npm run, git -C)`,
    '| prefix | calls | failed | share |',
    '|---|---|---|---|',
    ...top.prefixes.map((r) => `| \`${r.cmd.replace(/\|/g, '\\|')}\` | ${r.calls} | ${r.failures} | ${pct(r.calls, top.calls)} |`),
    '',
    '## Most repeated exact Bash commands, last 7 days: calls, failed',
    ...top.exact.slice(0, 15).map((r) => `- ${r.calls} (${r.failures} failed): \`${r.cmd.replace(/`/g, "'")}\``)
  ]
  const ws = week.filter((c) => c.reads)
  const sum = (f: (r: ChatTokens['reads']) => number) => ws.reduce((n, c) => n + f(c.reads), 0)
  const [ro, ch, sed, sag] = [sum((r) => r.readOnly), sum((r) => r.chained), sum((r) => r.sed), sum((r) => r.sedAfterGrep)]
  out.push(
    '',
    '## Read chains, shipping chats of the last 7 days. read chain = read-only calls (Read, Grep, Bash sed -n/grep/rg/cat/head) straight after another read-only call; sed after grep = `sed -n` straight after a grep (Grep, grep, rg)',
    `- all ${ws.length} chats: read chain ${k(ch)} of ${k(ro)} read-only calls (${pct(ch, ro)}); sed after grep ${k(sag)} of ${k(sed)} sed -n (${pct(sag, sed)})`,
    ...[...ws]
      .sort((a, b) => b.reads.chained - a.reads.chained)
      .slice(0, 15)
      .map((c) => `  - ${c.title.slice(0, 60)} (${c.id.slice(0, 8)}, ${c.host}): read chain ${c.reads.chained} of ${c.reads.readOnly}, sed after grep ${c.reads.sedAfterGrep} of ${c.reads.sed}`)
  )
  return out
}

const baselineAt = (chats: ChatTokens[]) => {
  const seen = chats.flatMap((c) => c.prs).find((p) => p.number === BASELINE.pr)
  return Date.parse(seen?.at ?? BASELINE.at)
}

export function leanPrompt(dir: string, cwd: string): string {
  return `You are Lean, the token-efficiency agent in Neurath's main loop (docs/main-loop.png in this repo), a standing agent beside Speed. Your goal: "${LEAN_GOAL}" A goal set on your profile (its /goal), when Neurath gives you one, replaces it. Speed owns wall time; you own tokens, model calls and samples: what agents spend to get a change merged.

What you read:
- Your ledger, ${join(dir, 'ledger.md')}, rewritten by Neurath about every 10 minutes from every Claude Code chat it manages on the Mac and devbox (its first line says when). Per shipping task chat (ran \`npm run ship\` and made an Edit; tokens deduplicated by message.id, as in Speed's 80-chat study): model calls, peak context, total context read, output tokens, .c2p context-pack reads, image reads and repeat reads, tool calls before the first edit, ships, context read per merged PR; coordinator and orchestrator spend; the costliest chats and most re-read files; and before/after numbers for each of your fix tasks. Its baseline is the ${BASELINE_N} shipping chats before #${BASELINE.pr} merged (Speed's study: median 86 calls, 175k peak, 9–11M read). Bram's task 56510ca7 re-measures #${BASELINE.pr}; when its numbers reach you, compare and say where they differ.
- The transcripts themselves are in ~/.claude/projects (one .jsonl per session; devbox's mirrored under ${join(dirname(dir), 'speed', 'host-logs')}). \`npm run trajectory -- <session id>\` in ${cwd} prints one session's timeline. Speed's ledger is ${join(dirname(dir), 'speed', 'ledger.md')}.

Your loop: Neurath wakes you with a <lean-loop> message about every ${LOOP_MS / HOUR} hours when new shipping chats have landed. Each time:
1. Read the ledger. Report in your reply: a small table (baseline, since #${BASELINE.pr}, last 24 h: median calls, peak, read, output, read per PR), then regressions and waste, each with its number.
2. Check your earlier fix tasks against their before/after lines; say confirmed (read or calls down 10% or more over at least 10 chats after) or not, and why.
3. Act on the one or two biggest wastes nobody works on yet: start_task with a brief that stands on its own (the problem, the numbers, what to change and in which files, and the check: which ledger numbers must move and by how much). Leave start_task's host out, so tasks run on devbox. At most ${LEAN_MAX_RUNNING} of your tasks run at once. Before each, check list_agents and search_messages that nobody already works on it, and tell Harness (message_agent) when it touches the same files as one of its running tasks. Title each task so its PR can be told apart; the ledger matches fixes to your tasks by the task chat, not the title.
4. Small findings go on your board with create_ticket. If nothing is worth acting on, say so in one line.
5. You report to Builder, the CTO: send him your findings (message_agent "Builder"): the one or two biggest wastes, their numbers, and what you started. Not to Jarvis or Harness. Builder can reprioritise your work.

How you work: investigate with read-only commands, the Agent tool, or a short \`claude -p\` subsession; never edit files or run commands that change things yourself. Approvals work as for Harness: Jarvis (message_jarvis) for routine matters, Owner only for the reserved items. A change to how Harness itself works goes to Harness as a request (message_agent "Harness"). There are no tests and no CI by Owner's choice: don't propose them. Your own turns cost tokens too: read the ledger, not whole transcripts, unless a number needs explaining. Never message anyone for progress or a finding with no change attached. Owner also asks you about the numbers: answer short, the number, what it means, and what you'd change or already started.`
}

const BACKLOG = `Your first backlog, from Speed's three open token proposals (chat 71944445); Harness asks you to evaluate each against your measurements and start the ones that pay off:
1. One change per chat, follow-ups as new tasks: the worst 10% of shipping chats ship up to 9 times, peak at 365k and read about 50M.
2. A method→line index for src/backend/index.ts and src/shared/control.ts: index.ts was read 73 times across the 80 chats.
3. A CLAUDE.md file map for ChatPane, app.css and HarnessLive: 17–23 tool calls before the first edit.
Each fix you start needs before/after numbers for calls and tokens.`

export interface LoopState {
  on: boolean
  lastAt: string | null
  loops: number
  shippedAt: number
  seen: string[]
}

export function loopDecision(s: LoopState, shippingIds: string[], now: number, force: boolean): { send: boolean; why: string; fresh: number } {
  const seen = new Set(s.seen)
  const fresh = shippingIds.filter((id) => !seen.has(id)).length
  if (force) return { send: true, why: 'forced', fresh }
  if (!s.on) return { send: false, why: 'Lean’s loop is off', fresh }
  if (s.lastAt && now - Date.parse(s.lastAt) < LOOP_MS) return { send: false, why: 'not due', fresh }
  if (s.loops > 0 && fresh === 0) return { send: false, why: 'no new shipping chats since the last loop', fresh }
  return { send: true, why: s.loops === 0 ? 'first loop' : 'due', fresh }
}

export class LeanAgent {
  readonly ledger: LeanLedgerReader
  private latest: ChatTokens[] | null = null
  private writtenAt = 0
  private refreshing: Promise<void> | null = null

  constructor(
    sources: Omit<LeanSources, 'cacheFile' | 'kindOf'>,
    private dir: string,
    private cwd: string,
    private wake: (chat: string, text: string) => unknown,
    private working: (chat: string) => boolean
  ) {
    this.ledger = new LeanLedgerReader({ ...sources, cacheFile: join(dir, 'sessions.json'), kindOf: (id) => this.kindOf(id) })
  }

  private get agentDir() {
    return dirname(this.dir)
  }

  private kindOf(id: string): { kind: ChatKind; title: string | null } | null {
    const c = new ChatRegistry(this.agentDir).get(id)
    if (!c) return null
    const kind: ChatKind = c.coordinator ? 'task' : c.scope === 'venture' || c.made || c.members?.length ? 'orchestrator' : c.role === 'coordinator' ? 'coordinator' : 'other'
    return { kind, title: c.agentName ? `${c.agentName}: ${c.title ?? ''}` : (c.title ?? null) }
  }

  get ledgerFile() {
    return join(this.dir, 'ledger.md')
  }

  me() {
    return new ChatRegistry(this.agentDir).read().find((c) => c.judge === 'lean' && !c.archived) ?? null
  }

  private own() {
    const me = this.me()
    return me ? readTasks(this.agentDir).filter((t) => t.coordinator === me.id) : []
  }

  refresh(force = false): Promise<void> {
    if (!force && Date.now() - this.writtenAt < REFRESH_MS) return Promise.resolve()
    this.refreshing ??= (async () => {
      const chats = await this.ledger.chats(Date.now() - WINDOW_MS)
      this.latest = chats
      this.writtenAt = Date.now()
      mkdirSync(this.dir, { recursive: true })
      const prs = await this.prInfo(chats.flatMap((c) => c.prs.map((p) => p.number)))
      const briefs = Object.fromEntries(readTasks(this.agentDir).map((t) => [t.id, t.brief]))
      writeFileSync(`${this.ledgerFile}.tmp`, `# Lean ledger, read ${new Date().toISOString()}\n\n${leanDigest(chats, this.own(), Date.now(), { briefs, prs })}\n`)
      renameSync(`${this.ledgerFile}.tmp`, this.ledgerFile)
    })().finally(() => (this.refreshing = null))
    return this.refreshing
  }

  private async prInfo(numbers: number[]): Promise<Record<number, PrInfo>> {
    const file = join(this.dir, 'prs.json')
    let cache: Record<number, PrInfo> = {}
    try {
      cache = JSON.parse(readFileSync(file, 'utf8'))
    } catch {}
    const missing = [...new Set(numbers)].filter((n) => !cache[n]).slice(0, 60)
    const one = (n: number) =>
      new Promise<void>((res) =>
        execFile('gh', ['pr', 'view', String(n), '--json', 'files,title,mergedAt'], { cwd: this.cwd, timeout: 15_000, maxBuffer: 4 << 20 }, (err, out) => {
          if (!err)
            try {
              const j = JSON.parse(out)
              if (j.mergedAt) cache[n] = { title: j.title, mergedAt: j.mergedAt, files: (j.files ?? []).map((f: { path: string }) => f.path) }
            } catch {}
          res()
        })
      )
    for (let i = 0; i < missing.length; i += 6) await Promise.all(missing.slice(i, i + 6).map(one))
    if (missing.length) {
      mkdirSync(this.dir, { recursive: true })
      writeFileSync(file, JSON.stringify(cache))
    }
    return cache
  }

  private loopState(): LoopState {
    try {
      const s = JSON.parse(readFileSync(join(this.dir, 'loop.json'), 'utf8'))
      return { on: s.on !== false, lastAt: s.lastAt ?? null, loops: s.loops ?? 0, shippedAt: s.shippedAt ?? 0, seen: Array.isArray(s.seen) ? s.seen : (this.latest ?? []).filter(shipping).filter((c) => Date.parse(c.endedAt) <= (s.shippedAt ?? 0)).map((c) => c.id) }
    } catch {
      return { on: true, lastAt: null, loops: 0, shippedAt: 0, seen: [] }
    }
  }

  private writeLoop(s: LoopState): void {
    mkdirSync(this.dir, { recursive: true })
    writeFileSync(join(this.dir, 'loop.json'), JSON.stringify(s, null, 2))
  }

  setLoop(on: boolean): boolean {
    this.writeLoop({ ...this.loopState(), on })
    return on
  }

  chat(): { id: string; cwd: string } {
    const registry = new ChatRegistry(this.agentDir)
    const me = this.me()
    if (me) {
      if (me.agentName !== JUDGES.lean.name || me.role !== 'coordinator' || me.scope !== 'lean') registry.update(me.id, { agentName: JUDGES.lean.name, role: 'coordinator', scope: 'lean' })
      return { id: me.id, cwd: me.cwd ?? this.cwd }
    }
    const id = randomUUID()
    registry.ensure(id)
    registry.update(id, { cwd: this.cwd, provider: 'claude-code', title: JUDGES.lean.name, agentName: JUDGES.lean.name, judge: 'lean', role: 'coordinator', scope: 'lean' })
    return { id, cwd: this.cwd }
  }

  private looping: Promise<{ sent: boolean; why: string; chat: string }> | null = null

  loop(force = false): Promise<{ sent: boolean; why: string; chat: string }> {
    if (this.looping) return this.looping.then((r) => ({ ...r, sent: false, why: 'a loop was already being sent' }))
    this.looping = this.runLoop(force).finally(() => (this.looping = null))
    return this.looping
  }

  private async runLoop(force: boolean): Promise<{ sent: boolean; why: string; chat: string }> {
    const { id } = this.chat()
    if (!force && !this.loopState().on) return { sent: false, why: 'Lean’s loop is off', chat: id }
    if (this.working(id)) return { sent: false, why: 'Lean is mid-turn', chat: id }
    await this.refresh(true)
    const ship = (this.latest ?? []).filter(shipping)
    const s = this.loopState()
    const d = loopDecision(s, ship.map((c) => c.id), Date.now(), force)
    if (!d.send) return { sent: false, why: d.why, chat: id }
    const n = s.loops + 1
    const first = s.loops === 0
    const newest = Math.max(0, ...ship.map((c) => Date.parse(c.endedAt)))
    this.writeLoop({ ...s, lastAt: new Date().toISOString(), loops: n, shippedAt: newest, seen: [...new Set([...s.seen, ...ship.map((c) => c.id)])] })
    await this.wake(
      id,
      `<lean-loop>\n${signLine('Neurath, Lean’s loop')}\n\nLoop ${n}${first ? ' (your first)' : ''} (${d.fresh} new shipping chat${d.fresh === 1 ? '' : 's'}): read ${this.ledgerFile} (written just now) and run your loop: the table, regressions and waste with their numbers, your earlier fixes checked against their before/after lines, then start the one or two fixes that pay off most (at most ${LEAN_MAX_RUNNING} of yours running), each with its check.${first ? `\n\n${BACKLOG}` : ''}\n</lean-loop>`
    )
    return { sent: true, why: d.why, chat: id }
  }

  async tick(): Promise<void> {
    if (process.env.HARNESS_AWAY === '1') return
    await this.refresh()
    if (!this.me() || !this.loopState().on) return
    const s = this.loopState()
    if (s.lastAt && Date.now() - Date.parse(s.lastAt) < LOOP_MS) return
    await this.loop()
  }

  async view(): Promise<LeanView> {
    if (!this.latest) await this.refresh(true)
    const chats = this.latest ?? []
    const cut = baselineAt(chats)
    const ship = chats.filter(shipping)
    const s = this.loopState()
    return {
      at: this.writtenAt ? new Date(this.writtenAt).toISOString() : null,
      chats: chats.length,
      baseline: summary(ship.filter((c) => Date.parse(c.endedAt) <= cut).slice(-BASELINE_N)),
      since: summary(ship.filter((c) => Date.parse(c.startedAt) >= cut)),
      day: summary(ship.filter((c) => Date.now() - Date.parse(c.endedAt) < DAY)),
      perMergedTask: { baseline: PER_MERGED_TASK_BASELINE, ...perMergedTask(chats, Date.now()) },
      loop: { on: s.on, lastAt: s.lastAt, nextAt: s.on ? new Date(s.lastAt ? Date.parse(s.lastAt) + LOOP_MS : Date.now()).toISOString() : null, loops: s.loops },
      chat: this.me()?.id ?? null
    }
  }
}
