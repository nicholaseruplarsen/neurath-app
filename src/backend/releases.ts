import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { repositoryFromRemote } from './github'
import { uiParts, type Release, type ReleasePr, type ReleasesView, type SnapshotMeta } from '../shared/releases'

const FETCH_MS = 60_000
const LOG_LIMIT = 600
const MEMO_MS = 30_000
const CACHE_FILE = join(homedir(), '.neurath', 'releases-log-cache.json')

const run = (cwd: string, args: string[], input?: string): Promise<string> =>
  new Promise((ok, fail) => {
    const p = execFile('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 30_000 }, (e, out, err) => (e ? fail(new Error(String(err || e.message).trim())) : ok(out)))
    if (input !== undefined) p.stdin?.end(input)
  })

const semver = (v: string) => v.replace(/^v/, '').split('.').map((n) => Number(n) || 0)
const newer = (a: string, b: string) => {
  const [x, y] = [semver(a), semver(b)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]
  return 0
}

export class Releases {
  private fetched = 0
  private fetching: Promise<void> | null = null
  private fetchedAt: string | null = null
  private fetchError: string | null = null
  private repo: string | null
  private cache: Record<string, ReleasePr[]> = (() => {
    try {
      return JSON.parse(readFileSync(CACHE_FILE, 'utf8')) as Record<string, ReleasePr[]>
    } catch {
      return {}
    }
  })()
  private dirty = false

  private async cachedLog(key: string, range: string[]): Promise<ReleasePr[]> {
    const hit = this.cache[key]
    if (hit) return hit
    const prs = await this.log(range)
    this.cache[key] = prs
    this.dirty = true
    return prs
  }

  private saveCache(): void {
    if (!this.dirty) return
    this.dirty = false
    try {
      mkdirSync(join(homedir(), '.neurath'), { recursive: true })
      writeFileSync(CACHE_FILE, JSON.stringify(this.cache))
    } catch {
      return
    }
  }

  constructor(private dir = process.env.HARNESS_REPO_DIR || resolve(__dirname, '../..')) {
    this.repo = repositoryFromRemote(dir)
  }

  private refresh(force = false): Promise<void> {
    if (!force && Date.now() - this.fetched < FETCH_MS) return Promise.resolve()
    this.fetched = Date.now()
    this.fetching ??= run(this.dir, ['fetch', '-q', '--no-write-fetch-head', 'origin', '+refs/snapshots/*:refs/snapshots/*', '+refs/tags/v*:refs/tags/v*'])
      .then(
        () => {
          this.fetchedAt = new Date().toISOString()
          this.fetchError = null
        },
        (e: Error) => void (this.fetchError = e.message)
      )
      .finally(() => (this.fetching = null))
    return this.fetching
  }

  private async log(range: string[]): Promise<ReleasePr[]> {
    const out = await run(this.dir, ['log', '--first-parent', `-n${LOG_LIMIT}`, '--name-only', '--format=%x1e%H%x1f%cI%x1f%s', ...range]).catch(() => '')
    return out
      .split('\x1e')
      .filter((chunk) => chunk.trim())
      .flatMap((chunk) => {
        const [head, ...files] = chunk.split('\n').filter(Boolean)
        const [sha, date, subject] = head.split('\x1f')
        const m = /^(.*) \(#(\d+)\)$/.exec(subject ?? '')
        return m ? [{ number: Number(m[2]), title: m[1], sha, date, snapshots: false, ui: uiParts(files) }] : []
      })
  }

  private async snapshotPrs(): Promise<Set<number>> {
    const out = await run(this.dir, ['for-each-ref', '--format=%(refname:lstrip=2)', 'refs/snapshots/']).catch(() => '')
    return new Set(out.split('\n').map(Number).filter((n) => n > 0))
  }

  private memo: { at: number; view: ReleasesView } | null = null
  private building: Promise<ReleasesView> | null = null

  private whole(fresh: boolean): Promise<ReleasesView> {
    const age = this.memo ? Date.now() - this.memo.at : Infinity
    if (!fresh && this.memo && age < MEMO_MS) return Promise.resolve(this.memo.view)
    const next = (this.building ??= this.build(fresh, 0, 1000)
      .then((view) => ((this.memo = { at: Date.now(), view }), view))
      .finally(() => (this.building = null)))
    return !fresh && this.memo ? Promise.resolve(this.memo.view) : next
  }

  async view(fresh = false, offset: unknown = 0, limit: unknown = 1000, headersOnly: unknown = false): Promise<ReleasesView> {
    const from = Math.max(0, Math.floor(Number(offset) || 0))
    const count = Math.max(1, Math.floor(Number(limit) || 1000))
    const all = await this.whole(fresh === true)
    const releases = all.releases.slice(from, from + count).map((r) => (headersOnly === true ? { ...r, count: r.prs.length, prs: [] } : r))
    return { ...all, unreleased: from === 0 ? all.unreleased : [], releases, offset: from, total: all.releases.length }
  }

  async prs(tag: unknown): Promise<ReleasePr[]> {
    const t = String(tag ?? '')
    if (!/^v\d+\.\d+\.\d+$/.test(t)) throw new Error('tag is a release tag like v2.4.0, from releases.view')
    const hit = (await this.whole(false)).releases.find((r) => r.tag === t)
    if (!hit) throw new Error(`no release ${t}`)
    return hit.prs
  }

  private async build(fresh: boolean, from: number, count: number): Promise<ReleasesView> {
    const wait = this.refresh(fresh === true)
    if (fresh === true) await Promise.race([wait, new Promise((r) => setTimeout(r, 8000))])
    const [tagOut, snaps, devSha] = await Promise.all([
      run(this.dir, ['for-each-ref', '--format=%(refname:short)%1f%(creatordate:iso-strict)%1f%(objectname)', 'refs/tags/v*']).catch(() => ''),
      this.snapshotPrs(),
      run(this.dir, ['rev-parse', '--verify', '-q', 'origin/dev^{commit}']).then((s) => s.trim(), () => '')
    ])
    const tags = tagOut.split('\n').filter(Boolean).map((l) => l.split('\x1f')).filter(([t]) => /^v\d+\.\d+\.\d+$/.test(t)).sort((a, b) => newer(a[0], b[0]))
    const sha = new Map(tags.map(([t, , s]) => [t, s]))
    const page = tags.map((t, i) => [t, i] as const).reverse().slice(from, from + count)
    const releases: Release[] = await Promise.all(
      page.map(async ([[tag, date], i]) => {
        const patch = semver(tag)[2] > 0
        const [maj, min] = semver(tag)
        const prev = [...tags.slice(0, i)].reverse().find(([t]) => (patch ? semver(t)[0] === maj && semver(t)[1] === min : semver(t)[2] === 0))?.[0]
        const prs = await this.cachedLog(`${prev ? sha.get(prev) : ''}..${sha.get(tag)}`, prev ? [`${prev}..${tag}`] : [tag])
        return { version: tag.slice(1), tag, date: date ?? null, prs }
      })
    )
    const last = tags.filter(([t]) => semver(t)[2] === 0).at(-1)?.[0]
    const unreleased = from === 0 && devSha ? await this.cachedLog(`${last ? sha.get(last) : ''}..${devSha}`, last ? [`${last}..origin/dev`] : ['origin/dev']) : []
    this.saveCache()
    const mark = (p: ReleasePr) => ({ ...p, snapshots: snaps.has(p.number) })
    return {
      repo: this.repo,
      unreleased: unreleased.map(mark),
      releases: releases.map((r) => ({ ...r, prs: r.prs.map(mark) })),
      offset: from,
      total: tags.length,
      fetchedAt: this.fetchedAt,
      fetchError: this.fetchError
    }
  }

  async snapshots(pr: unknown): Promise<SnapshotMeta | null> {
    const n = Number(pr)
    if (!Number.isInteger(n) || n <= 0) throw new Error('pr is a PR number')
    const show = () => run(this.dir, ['show', `refs/snapshots/${n}:meta.json`]).catch(() => null)
    const fetched = this.refresh()
    const text = (await show()) ?? (await fetched.then(show))
    if (text) return JSON.parse(text) as SnapshotMeta
    const local = join(homedir(), '.neurath', 'snapshots', String(n), 'meta.json')
    return existsSync(local) ? (JSON.parse(readFileSync(local, 'utf8')) as SnapshotMeta) : null
  }

  async snapshotHtml(pr: unknown, file: unknown): Promise<string> {
    const n = Number(pr)
    const name = String(file ?? '')
    if (!Number.isInteger(n) || n <= 0) throw new Error('pr is a PR number')
    if (!/^\d+-(before|after)\.html$/.test(name)) throw new Error('file is <n>-before.html or <n>-after.html, from snapshots.list')
    const text = await run(this.dir, ['show', `refs/snapshots/${n}:${name}`]).catch(() => null)
    if (text !== null) return text
    const local = join(homedir(), '.neurath', 'snapshots', String(n), name)
    if (existsSync(local)) return readFileSync(local, 'utf8')
    throw new Error(`#${n} has no ${name}`)
  }
}
