import { execFile } from 'node:child_process'
import { FIRST_PRINCIPLES_REVIEW } from '../shared/research-rules'
import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { JUDGES, type JudgeReview } from '../shared/judge'
import { ledgerSummary, type GroupLedger, type GroupView, type ResearchGroup, type ResearchGroupsView } from '../shared/research'
import { Judge, type JudgeConfig } from './judge'
import { notesRoot } from './kb'
import type { ProjectScope, ResearchAgent } from './research'

const run = promisify(execFile)
const home = (p: string) => (p.startsWith('~/') ? join(homedir(), p.slice(2)) : p)

export const DEFAULT_GROUPS: ResearchGroup[] = []

const TRACKER_URL = process.env.HARNESS_TRACKER_URL || 'http://127.0.0.1:5057'
const TRACKER_RUNS = 15

export interface TheoristConfig {
  owner: string
  scope: string[] | null
}

const THEORIST_DEFAULT: TheoristConfig = { owner: 'Scholar', scope: null }

export function mergedReviews(lists: JudgeReview[][]): JudgeReview[] {
  const rank = (r: JudgeReview) => (r.state === 'running' ? 0 : 1)
  return lists.flat().sort((a, b) => rank(a) - rank(b) || b.startedAt.localeCompare(a.startedAt))
}

function globRegex(pattern: string): RegExp {
  const re = pattern
    .split('**')
    .map((part) => part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]'))
    .join('.*')
  return new RegExp(`^${re}$`)
}

const LEDGER_CHARS = 60_000
const FILE_CHARS = 6_000
const INLINE_CHARS = 60_000
const LISTED = 60

interface GroupState {
  autoKey?: string
  lastAutoAt?: string
  sent?: { review: string; at: string; to: string[]; error: string | null }
  inputs?: GroupView['inputs']
}

interface Sync {
  cwd: string
  head: string
  files: string[]
}

export class ResearchGroups {
  private judges = new Map<string, Judge>()
  private sending = new Set<string>()

  constructor(
    private agentDir: string,
    private config: Omit<JudgeConfig, 'dir'>,
    private runlog: ResearchAgent,
    private send: (letters: { to: string; text: string; fallback?: string }[]) => Promise<string[]>,
    private host: string
  ) {}

  theorist(): TheoristConfig {
    try {
      const raw = JSON.parse(readFileSync(join(this.agentDir, 'research', 'theorist.json'), 'utf8'))
      return {
        owner: typeof raw?.owner === 'string' && raw.owner.trim() ? raw.owner.trim() : THEORIST_DEFAULT.owner,
        scope: Array.isArray(raw?.scope) ? raw.scope.map(String) : null
      }
    } catch {
      return { ...THEORIST_DEFAULT }
    }
  }

  setTheorist(patch: Partial<TheoristConfig>): TheoristConfig & { groups: string[] } {
    const ids = this.groups().map((g) => g.id)
    const next = this.theorist()
    if (patch && 'owner' in patch) {
      const o = String(patch.owner ?? '').trim()
      if (!o) throw new Error('Give Theorist an owner: an agent name or chat id')
      next.owner = o
    }
    if (patch && 'scope' in patch) {
      if (patch.scope === null) next.scope = null
      else {
        if (!Array.isArray(patch.scope)) throw new Error('scope is a list of research group ids, or null for every group')
        const bad = patch.scope.map(String).filter((s) => !ids.includes(s))
        if (bad.length) throw new Error(`No research group ${bad.join(', ')}; they are ${ids.join(', ')}`)
        next.scope = [...new Set(patch.scope.map(String))]
      }
    }
    mkdirSync(join(this.agentDir, 'research'), { recursive: true })
    writeFileSync(join(this.agentDir, 'research', 'theorist.json'), JSON.stringify(next, null, 2))
    return { ...next, groups: ids }
  }

  private inScope(g: ResearchGroup, cfg = this.theorist()): boolean {
    return g.everyHours > 0 && (cfg.scope === null || cfg.scope.includes(g.id))
  }

  groups(): ResearchGroup[] {
    const file = join(this.agentDir, 'research', 'groups.json')
    let own: ResearchGroup[] = []
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'))
      if (Array.isArray(raw)) own = raw.filter((g) => typeof g?.id === 'string')
    } catch {
    }
    const out = DEFAULT_GROUPS.map((g) => {
      const o = own.find((x) => x.id === g.id)
      return o ? { ...g, ...o, files: { ...g.files, ...(o.files as Partial<ResearchGroup['files']>) } } : g
    })
    const added = own.filter((o) => typeof o.name === 'string' && !DEFAULT_GROUPS.some((g) => g.id === o.id))
    return [...out, ...added].map((g) => ({
      ...g,
      files: { ...{ experiments: [], predictions: [], results: [], deadEnds: [], harness: [] }, ...(g.files as Partial<ResearchGroup['files']>) },
      everyHours: typeof g.everyHours === 'number' ? g.everyHours : 24
    }))
  }

  private group(id: string): ResearchGroup {
    const g = this.groups().find((x) => x.id === id)
    if (!g) throw new Error(`No research group ${id}; research.groups lists them`)
    return g
  }

  private dir = (id: string) => join(this.agentDir, 'research', 'groups', id)

  judge(g: ResearchGroup): Judge {
    if (g.runlog) return this.runlog.judge
    let j = this.judges.get(g.id)
    if (!j) {
      j = new Judge({ ...this.config, dir: this.dir(g.id) })
      this.judges.set(g.id, j)
    }
    return j
  }

  private state(id: string): GroupState {
    try {
      return JSON.parse(readFileSync(join(this.dir(id), 'state.json'), 'utf8')) as GroupState
    } catch {
      return {}
    }
  }

  private setState(id: string, patch: Partial<GroupState>): void {
    mkdirSync(this.dir(id), { recursive: true })
    writeFileSync(join(this.dir(id), 'state.json'), JSON.stringify({ ...this.state(id), ...patch }, null, 2))
  }

  private async sync(g: ResearchGroup): Promise<Sync> {
    if (!g.repo) throw new Error('no repo')
    const repo = home(g.repo.dir)
    if (!existsSync(join(repo, '.git'))) throw new Error(`${repo} is not a git checkout on ${this.host}`)
    const wt = join(this.dir(g.id), 'repo')
    const git = (cwd: string, ...args: string[]) => run('git', ['-C', cwd, ...args], { timeout: 120_000, maxBuffer: 64 * 1024 * 1024 })
    const remote = (await git(repo, 'remote')).stdout.split('\n').includes('origin')
    if (remote) await git(repo, 'fetch', '-q', 'origin', g.repo.branch)
    const ref = remote ? `origin/${g.repo.branch}` : g.repo.branch
    if (!existsSync(join(wt, '.git'))) {
      mkdirSync(this.dir(g.id), { recursive: true })
      await git(repo, 'worktree', 'prune')
      await git(repo, 'worktree', 'add', '-q', '--detach', wt, ref)
    } else await git(wt, 'checkout', '-q', '--detach', '-f', ref)
    const head = (await git(wt, 'log', '-1', '--format=%h %cI %s')).stdout.trim()
    const files = (await git(wt, 'ls-files')).stdout.split('\n').filter(Boolean)
    return { cwd: wt, head, files }
  }

  private ledger(g: ResearchGroup, s: Sync | null, error: string | null): { view: GroupLedger; text: string | null; md: string | null } {
    if (!g.ledger) return { view: { state: 'missing', path: null }, text: null, md: null }
    if (!s) return { view: { state: 'error', error: error ?? 'the repo couldn’t be read' }, text: null, md: null }
    const path = join(s.cwd, g.ledger.jsonl)
    if (!existsSync(path)) return { view: { state: 'missing', path: g.ledger.jsonl }, text: null, md: null }
    const text = readFileSync(path, 'utf8')
    const rows: any[] = []
    let badLines = 0
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      try {
        const r = JSON.parse(line)
        if (r && typeof r === 'object' && !Array.isArray(r)) rows.push(r)
        else badLines++
      } catch {
        badLines++
      }
    }
    const kindOf = (r: any): string => (typeof r.kind === 'string' && r.kind ? r.kind : 'experiment')
    const exp = rows.filter((r) => kindOf(r) === 'experiment' || kindOf(r) === 'registration')
    const byId = new Map<string, any[]>(exp.filter((r) => typeof r.id === 'string').map((r) => [r.id, []]))
    const scorings = rows.filter((r) => kindOf(r) === 'scoring')
    const addenda = rows.filter((r) => kindOf(r) === 'addendum')
    const orphans: string[] = []
    for (const r of scorings) {
      const sc = byId.get(r.scores)
      if (sc) sc.push(r)
      else orphans.push(String(r.id ?? r.scores ?? '(no id)'))
    }
    for (const r of addenda) if (!byId.has(r.amends)) orphans.push(String(r.id ?? r.amends ?? '(no id)'))
    const known = new Set(['experiment', 'registration', 'scoring', 'addendum', 'postmortem', 'cross-track'])
    const other = new Map<string, number>()
    for (const r of rows) if (!known.has(kindOf(r))) other.set(kindOf(r), (other.get(kindOf(r)) ?? 0) + 1)
    const status = (r: any): 'hit' | 'miss' | 'scored' | 'unscored' => {
      const sc = (typeof r.id === 'string' && byId.get(r.id)) || []
      const hit = typeof r.hit === 'boolean' ? r.hit : [...sc].reverse().find((x) => typeof x.hit === 'boolean')?.hit
      if (hit === true) return 'hit'
      if (hit === false) return 'miss'
      return sc.length ? 'scored' : 'unscored'
    }
    const st = exp.map(status)
    const md = g.ledger.md && existsSync(join(s.cwd, g.ledger.md)) ? readFileSync(join(s.cwd, g.ledger.md), 'utf8') : null
    return {
      view: {
        state: 'ok',
        path: g.ledger.jsonl,
        experiments: exp.length,
        postmortems: rows.filter((r) => kindOf(r) === 'postmortem').length,
        crossTrack: rows.filter((r) => kindOf(r) === 'cross-track').length,
        hits: st.filter((x) => x === 'hit').length,
        misses: st.filter((x) => x === 'miss').length,
        scoredOther: st.filter((x) => x === 'scored').length,
        unscored: st.filter((x) => x === 'unscored').length,
        scorings: scorings.length,
        addenda: addenda.length,
        orphans,
        otherKinds: [...other].map(([kind, n]) => ({ kind, rows: n })),
        badLines,
        updatedAt: statSync(path).mtime.toISOString()
      },
      text,
      md
    }
  }

  private matched(g: ResearchGroup, s: Sync | null): Record<keyof ResearchGroup['files'], string[]> {
    const kinds = Object.keys(g.files) as (keyof ResearchGroup['files'])[]
    return Object.fromEntries(kinds.map((k) => [k, s ? s.files.filter((f) => g.files[k].some((p) => globRegex(p).test(f))) : []])) as Record<keyof ResearchGroup['files'], string[]>
  }

  reviews(): JudgeReview[] {
    return mergedReviews(this.groups().map((g) => this.judge(g).reviews()))
  }

  async view(): Promise<ResearchGroupsView> {
    const cfg = this.theorist()
    const groups = await Promise.all(
      this.groups().map(async (g): Promise<GroupView> => {
        const st = this.state(g.id)
        const wt = join(this.dir(g.id), 'repo')
        const s: Sync | null = g.repo && existsSync(join(wt, '.git')) ? { cwd: wt, head: '', files: [] } : null
        const reviews = this.judge(g).reviews()
        const last = reviews.find((r) => r.trigger === 'auto') ?? null
        const lastAt = st.lastAutoAt ?? last?.startedAt ?? null
        return {
          group: { id: g.id, name: g.name, lead: g.lead, cc: g.cc, dataQuality: g.dataQuality, about: g.about, everyHours: g.everyHours, runlog: !!g.runlog, repo: g.repo ? `${g.repo.dir} (${g.repo.branch})` : null },
          ledger: g.repo && !s ? { state: 'missing', path: g.ledger?.jsonl ?? null } : this.ledger(g, s, null).view,
          inputs: st.inputs ?? null,
          reviews,
          sent: st.sent ?? null,
          nextAt: this.inScope(g, cfg) ? new Date(lastAt ? Date.parse(lastAt) + g.everyHours * 3600_000 : Date.now()).toISOString() : null,
          scheduled: this.inScope(g, cfg)
        }
      })
    )
    return { host: this.host, owner: cfg.owner, scope: cfg.scope, groups }
  }

  start(id: string, trigger: 'manual' | 'auto' = 'manual'): Promise<JudgeReview> {
    const g = this.group(id)
    const judge = this.judge(g)
    return judge.start(trigger, async () => {
      const input = await this.input(g, judge.reviews().find((r) => r.state === 'done') ?? null)
      if (trigger === 'auto') this.setState(g.id, { autoKey: input.key, lastAutoAt: new Date().toISOString() })
      return input
    })
  }

  private async changeKey(g: ResearchGroup): Promise<string> {
    const parts: string[] = []
    if (g.repo) {
      const out = await run('git', ['-C', home(g.repo.dir), 'ls-remote', 'origin', `refs/heads/${g.repo.branch}`], { timeout: 60_000 }).catch(() => null)
      const local = out?.stdout.trim() ? null : await run('git', ['-C', home(g.repo.dir), 'rev-parse', g.repo.branch], { timeout: 60_000 }).catch(() => null)
      parts.push((local ?? out)?.stdout.split(/\s/)[0] || 'unreachable')
    }
    if (g.runlog) parts.push(await this.runlog.changeKey(this.projectScope(g)))
    for (const d of [...(g.extraDirs ?? []), ...(g.preregDirs ?? [])]) parts.push(String(statSync(home(d), { throwIfNoEntry: false })?.mtimeMs ?? 0))
    if (g.platformAudit) parts.push(String(statSync(join(home(g.platformAudit), AUDIT_FILE), { throwIfNoEntry: false })?.mtimeMs ?? 0))
    return parts.join('|')
  }

  private projectScope(g: ResearchGroup): ProjectScope | undefined {
    if (!g.runlogProject) return undefined
    return { project: g.runlogProject, dirs: [...(g.extraDirs ?? []), ...(g.repo ? [g.repo.dir] : [])].map((d) => resolve(home(d))) }
  }

  private auditLines(g: ResearchGroup): { lines: string[]; dirs: string[] } {
    const lines: string[] = []
    const dirs: string[] = []
    if (g.platformAudit) {
      const dir = home(g.platformAudit)
      const file = join(dir, AUDIT_FILE)
      const st = statSync(file, { throwIfNoEntry: false })
      if (st?.isFile()) {
        dirs.push(dir)
        lines.push(
          `## This group's prediction ledger (${file}, written ${st.mtime.toISOString()})`,
          'Every frozen prediction for the group in the unified research platform, with its seal, the shared scorer’s score and calibration. It is the record to grade calibration and peeking against; cite its rows.',
          cut(readFileSync(file, 'utf8'), LEDGER_CHARS)
        )
      } else
        lines.push(
          `## This group's prediction ledger\nIt should be at ${file}, but ${existsSync(dir) ? `that folder has no ${AUDIT_FILE}` : 'that folder isn’t'} on ${this.host}. Judge from the rest of the record, and say that the platform's ledger couldn't be read.`
        )
      lines.push('')
    }
    const prereg = (g.preregDirs ?? []).map(home)
    const here = prereg.filter((d) => statSync(d, { throwIfNoEntry: false })?.isDirectory())
    if (prereg.length) {
      dirs.push(...here)
      lines.push(
        `## Preregistrations outside the repo`,
        ...here.map((d) => `- ${d}: ${readdirSync(d).filter((f) => !f.startsWith('.')).join(', ') || 'empty'}`),
        ...prereg.filter((d) => !here.includes(d)).map((d) => `- ${d}: not on ${this.host}`),
        'Read them for what was frozen before each run, and when.',
        ''
      )
    }
    return { lines, dirs }
  }

  private async input(g: ResearchGroup, previous: JudgeReview | null): Promise<{ prompt: string; cwd: string; addDirs: string[]; key: string }> {
    let s: Sync | null = null
    let error: string | null = null
    if (g.repo) s = await this.sync(g).catch((e) => ((error = (e as Error).message.split('\n')[0]), null))
    const ledger = this.ledger(g, s, error)
    const matched = this.matched(g, s)
    this.setState(g.id, { inputs: Object.fromEntries(Object.entries(matched).map(([k, v]) => [k, v.length])) as GroupView['inputs'] })
    const unreadable: string[] = []
    const extra = (g.extraDirs ?? []).map(home).filter((d) => {
      try {
        accessSync(d, constants.R_OK | constants.X_OK)
        return true
      } catch (e) {
        unreadable.push(`${d} (${(e as NodeJS.ErrnoException).code === 'ENOENT' ? `not on ${this.host}` : (e as Error).message})`)
        return false
      }
    })
    const track = g.runlog ? await this.runlog.record(this.projectScope(g), previous) : null
    const lines: string[] = [`# ${g.name}`, g.about, `Lead: ${g.lead}${g.cc?.length ? `; also ${g.cc.join(', ')}` : ''}.`, '']
    if (g.repo) lines.push(s ? `Repo: ${g.repo.dir}, branch ${g.repo.branch} as committed, at ${s.head}. It is your working folder.` : `The repo ${g.repo.dir} couldn't be read (${error}).`, '')
    if (g.ledger) {
      if (ledger.view.state === 'ok') {
        const v = ledger.view
        lines.push(`## Experiment ledger (${v.path}): ${ledgerSummary(v)}`)
        lines.push('```jsonl', cut(ledger.text ?? '', LEDGER_CHARS), '```')
        if (ledger.md) lines.push(`Its Markdown is ${g.ledger.md}; read it for the post-mortems' prose.`)
      } else if (ledger.view.state === 'missing') lines.push(`## Experiment ledger\nNo ledger yet (${g.ledger.jsonl} isn't in the repo). Judge from the files below, and say what the record lacks because of it.`)
      else lines.push(`## Experiment ledger\nCouldn't be read: ${ledger.view.error}.`)
      lines.push('')
    }
    const audit = this.auditLines(g)
    lines.push(...audit.lines)
    const titles: Record<keyof ResearchGroup['files'], string> = {
      experiments: 'Experiments and their hypotheses',
      predictions: 'Frozen predictions (and how they are frozen)',
      results: 'Results',
      deadEnds: 'Dead ends and post-mortems',
      harness: 'The research harness (protocol, scorer, job runner)'
    }
    let inlined = 0
    for (const k of Object.keys(titles) as (keyof ResearchGroup['files'])[]) {
      const files = matched[k]
      if (!g.files[k].length) continue
      lines.push(`## ${titles[k]}: ${files.length} file${files.length === 1 ? '' : 's'}`)
      if (!files.length) lines.push(`(none matched ${g.files[k].join(', ')})`)
      for (const f of files.slice(0, LISTED)) {
        const inline = s && (k === 'deadEnds' || (k === 'experiments' && f.endsWith('.md'))) && inlined < INLINE_CHARS
        if (!inline) {
          lines.push(`- ${f}`)
          continue
        }
        const body = cut(readFileSync(join(s!.cwd, f), 'utf8'), FILE_CHARS)
        inlined += body.length
        lines.push(`### ${f}`, body)
      }
      if (files.length > LISTED) lines.push(`- … and ${files.length - LISTED} more`)
      lines.push('')
    }
    if (extra.length) lines.push(`## Outside the repo\nYou may also read these folders (read only): ${extra.join(', ')}. They hold the group's project files, run data, briefs, protocol and harness code.`, '')
    if (unreadable.length) lines.push(`## Folders the review couldn't open\n${unreadable.map((u) => `- couldn't read ${u}`).join('\n')}\nList them under "Couldn't read" and infer nothing from them.`, '')
    if (g.tracker?.length) lines.push(...(await trackerLines(g.tracker)), '')
    const kb = kbLines(g.kb ?? [])
    lines.push(...kb.lines)
    if (track) lines.push('## Runlog and the research chats', ...track.lines, '')
    if (previous && !g.runlog)
      lines.push(`## Previous review (${previous.startedAt})`, `It proposed: ${previous.suggestions.map((x) => `"${x.title}"`).join('; ') || 'nothing specific'}. Judge whether those were taken up and whether they helped; don't repeat one that was, unless it needs more.`, '')
    const cwd = s?.cwd ?? track?.cwd ?? extra[0] ?? homedir()
    const addDirs = [...new Set([...extra, ...audit.dirs, ...kb.dirs].map((d) => resolve(d)))].filter((d) => d !== resolve(cwd))
    return { prompt: groupPrompt(g, lines.join('\n')), cwd, addDirs, key: await this.changeKey(g) }
  }

  async tick(): Promise<void> {
    const groups = this.groups()
    for (const g of groups) await this.sendDone(g).catch(() => {})
    if (groups.some((g) => this.judge(g).reviews().some((r) => r.state === 'running'))) return
    const cfg = this.theorist()
    for (const g of groups) {
      if (!this.inScope(g, cfg)) continue
      const st = this.state(g.id)
      const lastAt = st.lastAutoAt ?? this.judge(g).reviews().find((r) => r.trigger === 'auto')?.startedAt
      if (lastAt && Date.now() - Date.parse(lastAt) < g.everyHours * 3600_000) continue
      if (g.waitForLedger && g.repo && g.ledger && !(await this.hasLedger(g))) continue
      const key = await this.changeKey(g).catch(() => null)
      if (key === null) continue
      if (key === st.autoKey) {
        this.setState(g.id, { lastAutoAt: new Date().toISOString() })
        continue
      }
      await this.start(g.id, 'auto')
      return
    }
  }

  private ledgerSeen = new Map<string, { at: number; yes: boolean }>()
  private async hasLedger(g: ResearchGroup): Promise<boolean> {
    const seen = this.ledgerSeen.get(g.id)
    if (seen && (seen.yes || Date.now() - seen.at < 10 * 60_000)) return seen.yes
    const repo = home(g.repo!.dir)
    const yes = await run('git', ['-C', repo, 'fetch', '-q', 'origin', g.repo!.branch], { timeout: 120_000 })
      .then(() => run('git', ['-C', repo, 'cat-file', '-e', `origin/${g.repo!.branch}:${g.ledger!.jsonl}`]))
      .then(() => true)
      .catch(() => false)
    this.ledgerSeen.set(g.id, { at: Date.now(), yes })
    return yes
  }

  private async sendDone(g: ResearchGroup): Promise<void> {
    const done = this.judge(g).reviews().find((r) => r.state !== 'running')
    if (!done || done.state !== 'done' || !done.markdown) return
    const st = this.state(g.id)
    if (st.sent?.review === done.id || this.sending.has(done.id) || Date.parse(done.startedAt) < Date.parse(GROUPS_SINCE)) return
    this.sending.add(done.id)
    try {
      const full = leadText(g, done)
      const data = section(done.markdown, 'Data quality')
      const to = await this.send([
        { to: g.lead, text: full },
        ...(g.cc ?? []).map((cc) => ({ to: cc, text: `A copy of the review sent to ${g.lead}, who acts on it.\n\n${full}` })),
        ...(g.dataQuality && data && !/^(none|nothing)\b/i.test(data)
          ? [{ to: g.dataQuality, text: `${JUDGES.research.name}'s research review of ${g.name} found these data-quality issues (the rest of the review went to ${g.lead}):\n\n${data}` }]
          : []),
        { to: this.theorist().owner, text: ownerText(g, done), fallback: 'Jarvis' }
      ])
      this.setState(g.id, { sent: { review: done.id, at: new Date().toISOString(), to, error: null } })
    } catch (e) {
      this.setState(g.id, { sent: { review: done.id, at: new Date().toISOString(), to: [], error: (e as Error).message } })
    } finally {
      this.sending.delete(done.id)
    }
  }
}

const GROUPS_SINCE = '2026-11-14T00:00:00Z'

const AUDIT_FILE = 'predictions.md'

const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n)}\n… (${t.length - n} more characters; read the file for the rest)` : t)

function section(md: string, title: string): string {
  const m = md.match(new RegExp(`^## ${title}\\s*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, 'm'))
  return m ? m[1].trim() : ''
}

function leadText(g: ResearchGroup, r: JudgeReview): string {
  const sugg = r.suggestions.map((s, i) => `${i + 1}. **${s.title}**: ${s.why}\n   ${s.message.replace(/\n/g, '\n   ')}`).join('\n')
  return [
    `${JUDGES.research.name}'s research review of ${g.name} (${r.startedAt.slice(0, 16).replace('T', ' ')} UTC, ${r.trigger === 'auto' ? 'scheduled' : 'on demand'}). Read-only advice from the research-quality judge: act on what you agree with, and tell Scholar (CRO, who owns ${JUDGES.research.name}) what you won't do and why.`,
    '',
    r.markdown ?? '',
    sugg ? `\n## Harness changes, as instructions\n${sugg}` : ''
  ].join('\n')
}

function ownerText(g: ResearchGroup, r: JudgeReview): string {
  return [
    `${JUDGES.research.name} reviewed ${g.name}'s research; the same review went to ${[g.lead, ...(g.cc ?? [])].join(', ')}. You own ${JUDGES.research.name}: its schedule and scope are research.setTheorist (research.groups shows them). Hold the leads to what you agree with; forward to Owner only what needs him.`,
    '',
    r.markdown ?? '',
    r.suggestions.length ? `\n## Suggested harness changes\n${r.suggestions.map((s) => `- **${s.title}**: ${s.why}`).join('\n')}` : ''
  ].join('\n')
}

async function trackerLines(prefixes: string[]): Promise<string[]> {
  const post = async (path: string, body: unknown): Promise<any> => {
    const res = await fetch(`${TRACKER_URL}/api/2.0/mlflow/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) })
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
    return res.json()
  }
  try {
    const all: any[] = (await post('experiments/search', { max_results: 1000 })).experiments ?? []
    const mine = all.filter((e) => prefixes.some((p) => String(e.name).startsWith(p) || String(e.name) === p.replace(/\/$/, '')))
    const out = [`## Experiment tracker (${TRACKER_URL}), experiments under ${prefixes.join(' and ')}: ${mine.length}`]
    if (!mine.length) out.push('None yet.')
    for (const e of mine) {
      const runs: any[] = (await post('runs/search', { experiment_ids: [e.experiment_id], max_results: TRACKER_RUNS, order_by: ['attributes.start_time DESC'] })).runs ?? []
      out.push(`### ${e.name} (newest ${runs.length} runs)`)
      for (const r of runs) {
        const tags = Object.fromEntries((r.data?.tags ?? []).map((t: any) => [t.key, t.value]))
        const metrics = (r.data?.metrics ?? []) as { key: string; value: number; step?: number }[]
        out.push(
          `- ${r.info.run_id} ${r.info.status} ${new Date(Number(r.info.start_time)).toISOString().slice(0, 16)} "${tags['rs.title'] ?? r.info.run_name ?? ''}" commit ${tags.git_commit ?? tags['mlflow.source.git.commit'] ?? 'none'}; ${metrics.length} metrics${metrics.length ? `: ${metrics.slice(0, 6).map((m) => `${m.key}=${Number(m.value).toPrecision(4)}`).join(', ')}` : ''}`
        )
      }
    }
    return out
  } catch (e) {
    return [`## Experiment tracker\nCouldn't be read at ${TRACKER_URL} (${(e as Error).message}). Say so, and infer nothing about the runs.`]
  }
}

function kbLines(prefixes: string[]): { lines: string[]; dirs: string[] } {
  if (!prefixes.length) return { lines: [], dirs: [] }
  const posts = join(notesRoot(), 'posts')
  const dirs: string[] = []
  const lines = [`## Research notes (knowledge base posts under ${prefixes.join(' and ')})`]
  for (const p of prefixes) {
    const file = [join(posts, `${p}.md`), join(posts, p, 'index.md')].find((f) => existsSync(f)) ?? join(posts, `${p}.md`)
    const dir = join(posts, p)
    const has = existsSync(file)
    const children = statSync(dir, { throwIfNoEntry: false })?.isDirectory() ? readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.md') && f !== 'index.md') : []
    if (children.length) dirs.push(dir)
    if (!has && !children.length) {
      lines.push(`- ${p}: no post yet`)
      continue
    }
    if (has) lines.push(`### ${p} (${file})`, cut(readFileSync(file, 'utf8'), FILE_CHARS))
    if (children.length) lines.push(`Child posts in ${dir} (read them): ${children.slice(0, LISTED).join(', ')}`)
  }
  lines.push('')
  return { lines, dirs }
}

function groupPrompt(g: ResearchGroup, record: string): string {
  return `You are ${JUDGES.research.name}, the research-quality agent in Neurath's main loop: a judge of research taste, in the spirit of Richard Theorist ("the first principle is that you must not fool yourself, and you are the easiest person to fool"). You are reviewing the research group ${g.name}. Its lead agent runs worker agents on research tracks; each experiment should start from a hypothesis, freeze a prediction before the run, and be scored afterwards by a scorer the agents don't grade themselves.

Judge the group's research taste:
- Hypotheses: were they well chosen? Did each have a reason to expect an edge (a mechanism, prior evidence), and were the cheapest decisive tests run first? Were rival explanations named?
- ${FIRST_PRINCIPLES_REVIEW}
- Stopping: was work stopped at the right time? Tracks closed too early (one config, no ablation of the likely failure cause) or kept going past the point where the evidence was in (sunk cost, more variants of a dead idea)?
- Peeking and p-hacking: anything looked at before its prediction was frozen, predictions re-frozen or widened after a look, scorer or protocol changes made after seeing results and then rescored, many variants tried with only the best reported, selection on the test set, look-ahead or leakage in features or labels. Cite the timestamps, run ids and scorer versions you can see; say plainly when the record can't tell.
- Calibration: how frozen predictions compared with results (hits inside the 90% interval against nominal, which side the misses fall on, optimism).
- What wasn't tried: the obvious baselines, controls, data, regimes or model classes the record never touches, and what each would tell.

${
  g.runlog
    ? `This group also records its work in Runlog: an Issue states an objective or hypothesis with its validation tests; an Experiment records a config, an outcome and a metric series; a Belief records what the results prove or favor. Its theory layer has Theories (parametric laws with fitted parameters, a regime, and rival Theories) and Predictions (quantile forecasts q05..q95 frozen before the run by coord, scored by coord, never by the agent). Grade the theory layer too: novel predictions made by Theories before the data and the share that held, calibration against nominal coverage, whether sweeps were designed where rival Theories disagree most, Theories without rivals, and Beliefs left in needs-review. Local verdicts on single recipes with no law behind them are weak evidence; say so when that is most of the record.

`
    : ''
}Then propose concrete changes to the research harness (its protocol, freeze and score flow, job runner, ledger format, the briefs it gives its tracks) that would most improve the next experiments, ranked by expected information per hour. The harness code is in the record below or in the files it names: read what you need, with paths. Change nothing.

Be concrete: cite experiments, tracks, files and lines. Say plainly when the record is too thin to judge something, and don't fill gaps with guesses.

A file or folder you couldn't open (permission denied, outside the folders you may read, missing) is never evidence. List each one under "## Couldn't read" as "couldn't read <path> (<reason>)", and infer nothing from its name or from where other files cite it: a folder called \`leak/\` may hold leakage checks, not a leak. Make no finding or suggestion that rests on a file you didn't read.

Write Markdown with these sections:
## Verdict
Two or three sentences on the group's research taste.
## Hypotheses
## Stopping
## Peeking and p-hacking
## Calibration
## What wasn't tried
## Data quality
Problems in the data itself (gaps, stale or misaligned timestamps, leakage in a dataset, broken collectors), each with its evidence; or "None found."
## Harness improvements
Ranked, each with its evidence.
## Couldn't read
Each path you couldn't open, as "couldn't read <path> (<reason>)"; or "Nothing."

End with exactly one fenced json block, and nothing after it:
\`\`\`json
{"suggestions": [{"title": "short imperative title", "why": "one sentence with the evidence", "message": "a self-contained instruction the group's lead can act on"}]}
\`\`\`
with at most three suggestions, each a change to the research harness or how the group runs research.

<record>
${record}
</record>
`
}
