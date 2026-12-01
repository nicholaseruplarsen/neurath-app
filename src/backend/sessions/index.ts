import { createHash } from 'node:crypto'
import { logRead, shared } from '../gate'
import { mkdirSync, readFileSync, renameSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { ActivityView, CloudStatus, Orchestration, Provider, SearchMatch, SessionItem, SessionSearch, SessionStores, SessionSummary, SessionTranscript, WorkerLink } from '../../shared/sessions'
import { exportMarkdown, present, search, type FullTranscript } from './present'
import { DesktopSessions } from './desktop'
import { CloudSessions, cloudFromEnv, cloudStore } from './cloud'
import { boatHome, boxOfLog, mirroredBoxes } from '../boat'
import type { Rewind } from '../chats'
import { claudeReader, listClaudeFiles, readClaudeAttachment, readClaudeFrom, summarizeClaude, type ClaudeRead } from './claude'
import { readTail, startsLine } from './jsonl'
import { ColdTails, markCold } from './cold-items'
import { SNAPSHOT_ITEMS, Snapshots } from './snapshots'
import { ParsedTranscripts } from './parsed'
import type { AttachmentData } from '../../shared/attachments'
import { listCodexFiles, readCodex, readCodexIndex, summarizeCodex, isInjected } from './codex'
import { ContentIndex } from './content'
import { claudeSignals, codexSignals, linkEvidence } from './links'

export function storesFromEnv(env: NodeJS.ProcessEnv = process.env): SessionStores {
  const appDir = env.HARNESS_CLAUDE_APP_DIR || (env.HARNESS_CLAUDE_DIR ? null : join(homedir(), 'Library/Application Support/Claude'))
  return {
    claudeDir: env.HARNESS_CLAUDE_DIR || join(homedir(), '.claude'),
    codexDir: env.HARNESS_CODEX_DIR || join(homedir(), '.codex'),
    claudeAppDir: appDir,
    summaryCache: env.HARNESS_SUMMARY_CACHE || (env.HARNESS_CLAUDE_DIR ? null : join(homedir(), '.neurath', 'cache', 'session-summaries.json')),
    cloud: cloudFromEnv(env)
  }
}

const SUMMARIES_VERSION = createHash('sha256').update(summarizeClaude.toString()).update(summarizeCodex.toString()).update(isInjected.toString()).digest('hex').slice(0, 16)

const TRANSCRIPTS_KEPT_BYTES = 120 * 1024 * 1024
const TRANSCRIPTS_ALWAYS_KEPT = 4
const TAIL_WAIT_MS = 40

interface KeptTranscript {
  key: string
  cut: string
  bytes: number
  transcript: FullTranscript
  read?: ClaudeRead
}

export class SessionCatalog {
  private cache = new Map<string, { key: string; summary: SessionSummary }>()
  private desktop: DesktopSessions
  readonly cloud: CloudSessions

  readonly content: ContentIndex

  private saving: NodeJS.Timeout | null = null

  constructor(readonly stores: SessionStores) {
    this.desktop = new DesktopSessions(stores.claudeAppDir ?? null, stores.summaryCache ? join(dirname(stores.summaryCache), 'desktop-records.json') : null)
    this.content = new ContentIndex(stores.summaryCache ? join(dirname(stores.summaryCache), 'session-text.json') : null)
    this.cloud = new CloudSessions(stores.cloud ?? { dir: null, api: '', token: null, org: null })
    this.snapshots = stores.summaryCache ? new Snapshots(join(dirname(stores.summaryCache), 'transcripts')) : null
    this.parsed = stores.summaryCache ? new ParsedTranscripts(join(dirname(stores.summaryCache), 'parsed')) : null
    if (stores.summaryCache)
      try {
        const kept = JSON.parse(readFileSync(stores.summaryCache, 'utf8'))
        if (kept.version === SUMMARIES_VERSION) for (const [path, entry] of Object.entries(kept.entries ?? {})) this.cache.set(path, entry as { key: string; summary: SessionSummary })
      } catch {
      }
  }

  private keep(): void {
    const file = this.stores.summaryCache
    if (!file || this.saving) return
    this.saving = setTimeout(() => {
      this.saving = null
      try {
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(`${file}.tmp`, JSON.stringify({ version: SUMMARIES_VERSION, entries: Object.fromEntries(this.cache) }))
        renameSync(`${file}.tmp`, file)
      } catch {
      }
    }, 2000)
    this.saving.unref()
  }

  private listed: SessionSummary[] | null = null
  private listedCloud: CloudStatus | null = null
  private changed = true
  private listing: Promise<SessionSummary[]> | null = null
  private watchers = new Map<string, FSWatcher>()
  private watching = false
  private refreshing: NodeJS.Timeout | null = null

  async list(): Promise<SessionSummary[]> {
    const kept = this.listed && !this.changed && this.cloud.state() === this.listedCloud && this.watched()
    return [...(kept ? this.listed! : await this.relist())]
  }

  async latestWithoutWaitingOnRelist(): Promise<readonly SessionSummary[]> {
    if (!this.listed) return this.list()
    if (this.changed || this.cloud.state() !== this.listedCloud || !this.watched()) void this.relist().catch(() => undefined)
    return this.listed
  }

  watch(): void {
    this.watching = true
    this.watched()
    void this.relist()
  }

  private relist(): Promise<SessionSummary[]> {
    this.listing ??= (async () => {
      this.changed = false
      this.listedCloud = this.cloud.state()
      try {
        const listed = (this.listed = await this.make())
        if (this.watching) void this.content.update(listed)
        return listed
      } finally {
        this.listing = null
      }
    })()
    return this.listing
  }

  private stale = (): void => {
    this.changed = true
    this.refreshing ??= setTimeout(() => {
      this.refreshing = null
      void this.relist()
    }, 1000)
    this.refreshing.unref()
  }

  private watched(): boolean {
    if (!this.watching) return false
    const { claudeDir, codexDir, claudeAppDir } = this.stores
    const dirs = [join(claudeDir, 'projects'), join(codexDir, 'sessions'), this.cloud.config.dir, claudeAppDir && join(claudeAppDir, 'claude-code-sessions'), this.boats && boatHome()]
    let all = true
    for (const dir of dirs) if (dir && !this.watchers.has(dir)) all = this.watchDir(dir, true) && all
    const names = join(codexDir, 'session_index.jsonl')
    if (!this.watchers.has(names)) all = this.watchDir(names, false) && all
    return all
  }

  private watchDir(path: string, recursive: boolean): boolean {
    try {
      const w = watch(path, { recursive, persistent: false }, (event) => {
        if (!recursive && event === 'rename') forget()
        this.stale()
      })
      const forget = () => {
        w.close()
        if (this.watchers.get(path) === w) this.watchers.delete(path)
        this.stale()
      }
      w.on('error', forget)
      this.watchers.set(path, w)
      return true
    } catch {
      return false
    }
  }

  private async make(): Promise<SessionSummary[]> {
    const [claudeFiles, codexFiles, names, desktop] = await Promise.all([
      this.claudeFiles(),
      listCodexFiles(this.stores.codexDir),
      readCodexIndex(this.stores.codexDir),
      this.desktop.records()
    ])
    const tasks = [
      ...claudeFiles.map((p) => this.summary(p, () => summarizeClaude(p))),
      ...codexFiles.map((p) => this.summary(p, () => summarizeCodex(p, names), names.get(idFromRollout(p) ?? '')))
    ]
    const all = (await Promise.all(tasks)).filter((s): s is SessionSummary => s !== null)
    const present = new Set([...claudeFiles, ...codexFiles])
    for (const path of this.cache.keys()) if (!present.has(path)) this.cache.delete(path)
    const unique = new Map<string, SessionSummary>()
    for (const s of all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.path.localeCompare(b.path))) {
      const key = `${s.provider}:${s.id}`
      if (unique.has(key)) continue
      unique.set(key, this.withCloud(withDesktop(s, desktop)))
    }
    return [...unique.values()]
  }

  async searchAll(query: string, limit?: number): Promise<SessionSearch> {
    const all = await this.list()
    const reading = this.content.update(all)
    let timer: NodeJS.Timeout | undefined
    await Promise.race([reading, new Promise((r) => (timer = setTimeout(r, 250)))])
    clearTimeout(timer)
    return this.content.search(query, all, limit)
  }

  async searchText(query: string, re: RegExp | null, limit: number): Promise<{ found: SessionSearch; sessions: SessionSummary[] }> {
    const all = await this.list()
    const reading = this.content.update(all)
    let timer: NodeJS.Timeout | undefined
    await Promise.race([reading, new Promise((r) => (timer = setTimeout(r, 5000)))])
    clearTimeout(timer)
    return { found: re ? this.content.grep(re, all, limit) : this.content.search(query, all, limit), sessions: all }
  }

  private get boats(): boolean {
    return !process.env.HARNESS_CLAUDE_DIR
  }

  private async claudeFiles(): Promise<string[]> {
    const dir = this.cloud.config.dir
    const boxes = this.boats ? mirroredBoxes() : []
    const [local, cloud, ...boats] = await Promise.all([listClaudeFiles(this.stores.claudeDir), dir ? listClaudeFiles(cloudStore(dir)) : Promise.resolve([]), ...boxes.map((b) => listClaudeFiles(join(boatHome(), b)))])
    return [...local, ...cloud, ...boats.flat()]
  }

  private withCloud(s: SessionSummary): SessionSummary {
    const box = s.provider === 'claude-code' ? boxOfLog(s.path) : null
    if (box) return { ...s, box }
    const dir = this.cloud.config.dir
    if (s.provider !== 'claude-code' || !dir || !s.path.startsWith(cloudStore(dir))) return s
    const cloud = this.cloud.meta(s.id)
    return cloud ? { ...s, cloud, ...(cloud.status === 'archived' ? { archived: true } : {}) } : s
  }

  private transcripts = new Map<string, KeptTranscript>()

  rewinds: (id: string) => Rewind[] = () => []

  async read(provider: Provider, id: string, limit?: number, until?: string, quick = false, span?: number): Promise<SessionTranscript | null> {
    const want = limit ?? SNAPSHOT_ITEMS
    const cut = provider === 'claude-code' ? JSON.stringify(this.rewinds(id).map((r) => r.from + r.end)) : ''
    const notKept = quick && !until && !this.keptTail(provider, id, cut)
    if (notKept && this.snapshots) {
      const snap = await this.snapshots.get(provider, id, want, cut)
      if (snap) {
        void this.full(provider, id).then((t) => t && this.snapshots?.keep(provider, id, t, cut), () => undefined)
        return snap
      }
    }
    if (notKept && provider === 'claude-code' && want <= SNAPSHOT_ITEMS) {
      const cold = await this.coldTail(id, want).catch(() => null)
      if (cold) {
        void this.full(provider, id).then((t) => t && this.snapshots?.keep(provider, id, t, cut), () => undefined)
        return cold
      }
    }
    const fresh = this.full(provider, id, until)
    const tail = quick && !until ? this.keptTail(provider, id, cut) : null
    if (tail) {
      const now = await Promise.race([fresh, new Promise<null>((r) => setTimeout(() => r(null), TAIL_WAIT_MS))])
      if (now === null) {
        void fresh.then((t) => t && this.snapshots?.keep(provider, id, t, cut), () => undefined)
        const whole = await stat(tail.path).then((s) => s.size === tail.bytes, () => false)
        return whole ? present(tail.transcript, want, span) : { ...present(tail.transcript, want, span), snapshot: true }
      }
    }
    const t = await fresh
    if (!t) return null
    if (!until) this.snapshots?.keep(provider, id, t, cut)
    return present(t, limit, span)
  }

  private snapshots: Snapshots | null

  private parsed: ParsedTranscripts | null

  private lastRead = new Map<string, { path: string; cut: string }>()

  private keptTail(provider: Provider, id: string, cut: string): { transcript: FullTranscript; path: string; bytes: number } | null {
    const last = this.lastRead.get(`${provider}:${id}`)
    const kept = last && last.cut === cut ? this.transcripts.get(last.path) : undefined
    return kept?.transcript.items.length ? { transcript: kept.transcript, path: last!.path, bytes: kept.bytes } : null
  }

  private async coldTail(id: string, want: number): Promise<SessionTranscript | null> {
    const summary = await this.find('claude-code', id)
    if (!summary || this.transcripts.get(summary.path)) return null
    const rewinds = this.rewinds(id)
    return readTail(summary.path, summary.sizeBytes, (lines, whole) => {
      const reader = claudeReader(summary, { rewinds })
      for (const l of lines) reader.line(l)
      const t = reader.transcript
      if (!whole && t.items.length <= want) return null
      const shown = { ...present(t, want), omitted: whole ? t.items.length - Math.min(t.items.length, want) : Math.max(1, t.items.length - want), snapshot: true }
      if (whole) return shown
      this.coldTails.keep(`claude-code:${id}`, t.items)
      return markCold(shown)
    })
  }

  hasSnapshot(provider: Provider, id: string): boolean {
    return !this.snapshots || this.snapshots.has(provider, id)
  }

  private coldTails = new ColdTails()

  async item(provider: Provider, id: string, index: number, cold?: boolean): Promise<SessionItem | null> {
    if (cold) return this.coldTails.item(`${provider}:${id}`, index)
    const t = await this.full(provider, id)
    return t?.items[index] ?? null
  }

  async search(provider: Provider, id: string, query: string): Promise<SearchMatch[]> {
    const t = await this.full(provider, id)
    return t ? search(t, query) : []
  }

  async exportMarkdown(provider: Provider, id: string, speaker: (role: 'user' | 'assistant') => string): Promise<string | null> {
    const t = await this.full(provider, id)
    return t ? exportMarkdown(t, speaker) : null
  }

  async find(provider: Provider, id: string): Promise<SessionSummary | null> {
    const claude = provider === 'claude-code'
    const [files, desktop, names] = await Promise.all([
      claude ? this.claudeFiles() : listCodexFiles(this.stores.codexDir),
      claude ? this.desktop.records() : Promise.resolve(new Map()),
      claude ? Promise.resolve(new Map<string, string>()) : readCodexIndex(this.stores.codexDir)
    ])
    const mine = files.filter((p) => (claude ? basename(p) === `${id}.jsonl` : idFromRollout(p) === id))
    const found = (await Promise.all(mine.map((p) => (claude ? this.summary(p, () => summarizeClaude(p)) : this.summary(p, () => summarizeCodex(p, names), names.get(id) ?? '')))))
      .filter((s): s is SessionSummary => s !== null && s.provider === provider && s.id === id)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.path.localeCompare(b.path))
    if (found[0]) return this.withCloud(withDesktop(found[0], desktop))
    return (await this.list()).find((s) => s.provider === provider && s.id === id) ?? null
  }

  async full(provider: Provider, id: string, until?: string): Promise<FullTranscript | null> {
    const summary = await this.find(provider, id)
    if (!summary) return null
    const rewinds = provider === 'claude-code' ? this.rewinds(id) : []
    const cut = rewinds.length || until ? `:${JSON.stringify([rewinds.map((r) => r.from + r.end), until ?? ''])}` : ''
    const key = `${summary.sizeBytes}:${summary.updatedAt}${cut}`
    const path = `${summary.path}${until ? `#${until}` : ''}`
    if (!until) this.lastRead.set(`${provider}:${id}`, { path, cut: JSON.stringify(rewinds.map((r) => r.from + r.end)) })
    const hit = this.transcripts.get(path)
    if (hit?.key === key) {
      this.transcripts.delete(path)
      this.transcripts.set(path, hit)
      return hit.transcript
    }
    const grown = hit?.read && hit.cut === cut && summary.sizeBytes >= hit.read.offset ? hit : null
    if (grown)
      return shared(`grow:${path}`, async () => {
        const at = grown.read!
        if (!(await startsLine(summary.path, at.offset))) return this.readFull(provider, summary, path, key, cut, rewinds, until)
        const read = await readClaudeFrom(summary.path, at.reader, at.offset)
        read.reader.transcript.summary = summary
        if (!cut) this.parsed?.save(summary.path, read.reader, read.offset)
        this.keepTranscript(path, { key, cut, bytes: summary.sizeBytes, transcript: read.reader.transcript, read })
        return read.reader.transcript
      })
    return this.readFull(provider, summary, path, key, cut, rewinds, until)
  }

  private readFull(provider: Provider, summary: SessionSummary, path: string, key: string, cut: string, rewinds: Rewind[], until?: string): Promise<FullTranscript> {
    return shared(`transcript:${path}:${key}`, () =>
      logRead(async () => {
        if (provider !== 'claude-code') {
          const transcript = await readCodex(summary.path, summary)
          this.keepTranscript(path, { key, cut, bytes: summary.sizeBytes, transcript })
          return transcript
        }
        const saved = !cut && !until ? await this.parsed?.load(summary.path, summary.sizeBytes) : null
        const read = await readClaudeFrom(summary.path, claudeReader(summary, { rewinds, until }, saved?.state), saved?.offset ?? 0)
        if (!cut && !until) this.parsed?.save(summary.path, read.reader, read.offset)
        this.keepTranscript(path, { key, cut, bytes: summary.sizeBytes, transcript: read.reader.transcript, ...(until ? {} : { read }) })
        return read.reader.transcript
      }, true)
    )
  }

  private keepTranscript(path: string, entry: KeptTranscript): void {
    this.transcripts.delete(path)
    this.transcripts.set(path, entry)
    let kept = 0
    for (const t of this.transcripts.values()) kept += t.bytes
    for (const [p, t] of this.transcripts) {
      if (kept <= TRANSCRIPTS_KEPT_BYTES || p === path || this.transcripts.size <= TRANSCRIPTS_ALWAYS_KEPT) break
      this.transcripts.delete(p)
      kept -= t.bytes
    }
  }

  async attachment(provider: Provider, id: string, attachmentId: string): Promise<AttachmentData | null> {
    if (provider !== 'claude-code') return null
    const summary = await this.find(provider, id)
    return summary ? readClaudeAttachment(summary.path, attachmentId) : null
  }

  async activity(now = Date.now()): Promise<ActivityView> {
    const all = await this.list()
    const age = (s: SessionSummary) => now - Date.parse(s.updatedAt)
    const day = all.filter((s) => age(s) < 24 * 3600_000)
    const claude = day.filter((s) => s.provider === 'claude-code')
    const codex = day.filter((s) => s.provider === 'codex')
    const [cs, xs] = await Promise.all([
      Promise.all(claude.map((s) => this.signals(s, () => claudeSignals(s.path)))),
      Promise.all(codex.map((s) => this.signals(s, () => codexSignals(s.path))))
    ])

    const groups: Orchestration[] = []
    const claimed = new Set<string>()
    claude.forEach((lead, i) => {
      const workers = codex.flatMap((w, j) => {
        const evidence = linkEvidence(cs[i], w, xs[j])
        return evidence ? [{ worker: w, evidence }] : []
      })
      workers.forEach((l) => claimed.add(l.worker.id))
      groups.push({ lead, workers })
    })
    for (const w of codex) if (!claimed.has(w.id)) groups.push({ lead: w, workers: [] })

    const latest = (g: Orchestration) => Math.min(age(g.lead), ...g.workers.map((l) => age(l.worker)))
    groups.sort((a, b) => latest(a) - latest(b))
    const hour = 3600_000
    return { inProgress: groups.filter((g) => latest(g) < hour), recent: groups.filter((g) => latest(g) >= hour) }
  }

  async workers(lead: SessionSummary): Promise<WorkerLink[]> {
    const cs = await this.signals(lead, () => claudeSignals(lead.path))
    if (!cs.traxNames.size && !cs.bridgedIds.size) return []
    const since = Date.parse(lead.startedAt ?? lead.updatedAt) || 0
    const codex = (await this.list()).filter((s) => s.provider === 'codex' && Date.parse(s.updatedAt) >= since)
    const xs = await Promise.all(codex.map((s) => this.signals(s, () => codexSignals(s.path))))
    return codex.flatMap((worker, i) => {
      const evidence = linkEvidence(cs, worker, xs[i])
      return evidence ? [{ worker, evidence }] : []
    })
  }

  private signalCache = new Map<string, { key: string; value: unknown }>()

  private async signals<T>(s: SessionSummary, compute: () => Promise<T>): Promise<T> {
    const key = `${s.sizeBytes}:${s.updatedAt}`
    const hit = this.signalCache.get(s.path)
    if (hit?.key === key) return hit.value as T
    const value = await compute()
    this.signalCache.set(s.path, { key, value })
    return value
  }

  private async summary(path: string, compute: () => Promise<SessionSummary>, extra = ''): Promise<SessionSummary | null> {
    try {
      const st = await stat(path)
      const key = `${st.size}:${st.mtimeMs}:${extra}`
      const hit = this.cache.get(path)
      if (hit?.key === key) return hit.summary
      const summary = await compute()
      this.cache.set(path, { key, summary })
      this.keep()
      return summary
    } catch {
      return null
    }
  }
}

function withDesktop(s: SessionSummary, desktop: Map<string, { title?: string | null; forkOf?: string | null; archived?: boolean }>): SessionSummary {
  const record = s.provider === 'claude-code' ? desktop.get(s.id) : undefined
  if (!record) return s
  return { ...s, ...(record.title ? { title: record.title } : {}), ...(record.forkOf ? { forkOf: record.forkOf } : {}), ...(record.archived ? { archived: true } : {}) }
}

function idFromRollout(path: string): string | null {
  return path.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/)?.[1] ?? null
}
