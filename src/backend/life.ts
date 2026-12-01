import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { basename, delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import { LIFE_FEEDS, type LifeHit, type LifeItem, type LifeQuery, type LifeView } from '../shared/life'
import { biggerAvatar, chromeCookies, parseSyndication, syndicationAvatar, syndicationToken, lingerAction, parseLikeArchive, parseSyncLock, parseTimeline, syncLockLive, timelineOp, type ChromeCookieRow, type PlainCookie, type SyncLock, type XTweet } from './life-x'
import { LifeStore } from './life-store'
import { cappedOptions } from './chromium-cap'
import { DatabaseSync } from 'node:sqlite'

const run = promisify(execFile)
const ROOT = process.env.HARNESS_LIFE_DIR || join(homedir(), '.neurath', 'life')
const DB = join(ROOT, 'life.db')
const CORPUS = join(ROOT, 'corpus')
const PROFILE = join(ROOT, 'x-browser')
const BRAVE = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'
const EVERY_MIN = 10
const BACKFILL_PAGES = 300
const PAGES = 25

let store: LifeStore | null = null
const db = (): LifeStore => (store ??= new LifeStore(DB))

const status = { running: null as string | null, signedIn: null as boolean | null, nextRun: null as number | null, signInAt: 0 }

const browser = (): string | null => (process.platform === 'darwin' && existsSync(BRAVE) ? BRAVE : null)

function profilePid(): number | null {
  try {
    const pid = Number(readlinkSync(join(PROFILE, 'SingletonLock')).split('-').pop())
    process.kill(pid, 0)
    return pid
  } catch {
    return null
  }
}

const profileOpen = (): boolean => profilePid() !== null

const LOCK = join(ROOT, 'sync.lock')

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function readLock(): SyncLock | null {
  try {
    return parseSyncLock(readFileSync(LOCK, 'utf8'))
  } catch {
    return null
  }
}

const syncBusy = (): boolean => !!status.running || syncLockLive(readLock(), Date.now(), alive)

function takeLock(): boolean {
  if (syncLockLive(readLock(), Date.now(), alive)) return false
  rmSync(LOCK, { force: true })
  try {
    mkdirSync(ROOT, { recursive: true })
    writeFileSync(LOCK, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: 'wx' })
    return true
  } catch {
    return false
  }
}

function dropLock(): void {
  if (readLock()?.pid === process.pid) rmSync(LOCK, { force: true })
}

async function isHeadless(pid: number): Promise<boolean> {
  try {
    return /--headless/.test((await run('/bin/ps', ['-o', 'command=', '-p', String(pid)], { timeout: 5_000 })).stdout)
  } catch {
    return false
  }
}

async function closeProfile(pid: number): Promise<void> {
  try {
    process.kill(pid, 'SIGTERM')
  } catch {}
  for (let i = 0; i < 20 && profilePid() === pid; i++) await sleep(500)
  if (profilePid() === pid)
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
}

const WINDOWS_JXA = `ObjC.import('CoreGraphics'); function run(a) { var pid = Number(a[0]), r = $.CGWindowListCopyWindowInfo(0, 0), n = $.CFArrayGetCount(r), k = 0; for (var i = 0; i < n; i++) { var d = ObjC.deepUnwrap(ObjC.castRefToObject($.CFArrayGetValueAtIndex(r, i))); if (d.kCGWindowOwnerPID === pid && d.kCGWindowLayer === 0 && d.kCGWindowBounds.Height > 100) k++ } return String(k) }`

async function browserWindows(pid: number): Promise<number | null> {
  try {
    return Number((await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', WINDOWS_JXA, String(pid)], { timeout: 10_000 })).stdout.trim())
  } catch {
    return null
  }
}

const FRONT_JXA = `ObjC.import('AppKit'); function run(a) { var app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(a[0])); return String(app && app.activateWithOptions(3)) }`

export function lifeView(): LifeView {
  const s = db()
  const counts = new Map(s.counts().map((c) => [c.feed, c]))
  return {
    sources: LIFE_FEEDS.map(({ feed, label }) => {
      const r = s.run(feed)
      return { feed, label, count: Number(counts.get(feed)?.count ?? 0), full: Number(counts.get(feed)?.full ?? 0), lastRun: r.lastRun, lastOk: r.lastOk, lastAdded: r.lastAdded, error: r.error, running: status.running === feed }
    }),
    total: s.total(),
    oldest: s.oldest(),
    db: DB,
    x: {
      browser: browser(),
      profile: existsSync(PROFILE),
      archive: (() => {
        try {
          return JSON.parse(s.meta('x.archive') ?? 'null')
        } catch {
          return null
        }
      })(),
      signedIn: status.signedIn ?? (s.meta('x.signedIn') === null ? null : s.meta('x.signedIn') === '1'),
      signInOpen: profileOpen() && !syncBusy(),
      handle: s.meta('x.handle'),
      everyMin: EVERY_MIN,
      nextRun: status.nextRun ? new Date(status.nextRun).toISOString() : null
    }
  }
}

async function archiveFile(path: string, name: string): Promise<string | null> {
  if (path.endsWith('.zip')) {
    try {
      return (await run('/usr/bin/unzip', ['-p', path, name], { maxBuffer: 512 * 1024 * 1024 })).stdout
    } catch {
      return null
    }
  }
  const p = statSync(path).isDirectory() ? join(path, name) : basename(path) === basename(name) ? path : join(path, '..', basename(name))
  return existsSync(p) ? readFileSync(p, 'utf8') : null
}

export async function importXArchive(path: unknown): Promise<{ likes: number; added: number; handle: string | null }> {
  if (typeof path !== 'string' || !existsSync(path)) throw new Error('Give the path of the X archive: the .zip, its unpacked folder, or data/like.js')
  const likes = await archiveFile(path, 'data/like.js')
  if (!likes) throw new Error('No data/like.js in that archive')
  const tweets = parseLikeArchive(likes)
  const s = db()
  const { added } = s.addTweets('x.likes', tweets)
  const account = await archiveFile(path, 'data/account.js')
  const handle = account ? (/"username"\s*:\s*"([^"]+)"/.exec(account)?.[1] ?? null) : null
  if (handle && !s.meta('x.handle')) s.setMeta('x.handle', handle)
  s.setMeta('x.archive', JSON.stringify({ path, at: new Date().toISOString(), likes: tweets.length }))
  writeCorpus()
  return { likes: tweets.length, added, handle }
}

function writeCorpus(): number {
  const s = db()
  const since = s.meta('corpus.at') ?? ''
  const dir = join(CORPUS, 'x')
  mkdirSync(dir, { recursive: true })
  let last = since
  let n = 0
  for (const r of s.each('x', since)) {
    const data = JSON.parse(r.data || '{}') as { quoted?: { author: string | null; text: string } | null }
    const head = [r.author ? `@${r.author}` : null, r.author_name, r.at?.slice(0, 10)].filter(Boolean).join(' · ')
    writeFileSync(join(dir, `${r.id}.md`), `${head}\n${r.text}\n${data.quoted ? `> @${data.quoted.author ?? '?'}: ${data.quoted.text}\n` : ''}`)
    if ((r as unknown as { updated: string }).updated > last) last = (r as unknown as { updated: string }).updated
    n++
  }
  if (last !== since) s.setMeta('corpus.at', last)
  return n
}

function onPath(name: string): string | null {
  for (const d of [...(process.env.PATH ?? '').split(delimiter), join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']) {
    const p = join(d, name)
    if (d && existsSync(p)) return p
  }
  return null
}

function rgDir(): string | null {
  if (onPath('rg')) return null
  const claude = onPath('claude')
  if (!claude) return null
  const dir = join(ROOT, 'bin')
  const link = join(dir, 'rg')
  try {
    const target = realpathSync(claude)
    if (!existsSync(link) || realpathSync(link) !== target) {
      mkdirSync(dir, { recursive: true })
      rmSync(link, { force: true })
      symlinkSync(target, link)
    }
    return dir
  } catch {
    return null
  }
}

async function meaning(query: string, n: number): Promise<{ uid: string; snippet: string }[]> {
  const sgrep = onPath('sgrep')
  if (!sgrep) throw new Error('Search by meaning needs sgrep: Tools → Chats on this machine → Search tools → sgrep → Get it')
  writeCorpus()
  const extra = rgDir()
  const env = { ...process.env, PATH: [extra, process.env.PATH].filter(Boolean).join(delimiter) }
  const { stdout } = await run(sgrep, ['--json', '-n', String(n), '--model', 'text', '--cache-dir', join(ROOT, 'sgrep-cache'), query, join(CORPUS, 'x')], { env, maxBuffer: 16 * 1024 * 1024, timeout: 120_000 }).catch((e: { code?: number; stdout?: string; message: string }) => {
    if (e.code === 1) return { stdout: '[]' }
    throw new Error(`sgrep failed: ${e.message.split('\n')[0]}`)
  })
  const hits = JSON.parse(stdout || '[]') as { path: string; content: string }[]
  return hits.map((h) => ({ uid: `x:${basename(h.path).replace(/\.md$/, '')}`, snippet: h.content.split('\n').slice(1).join(' ').slice(0, 240) }))
}

const inRange = (i: LifeItem, q: LifeQuery) =>
  (!q.feed || i.feeds.some((f) => f.feed === q.feed)) && (!q.author || i.author?.toLowerCase() === q.author.replace(/^@/, '').toLowerCase()) && (!q.since || (i.at ?? '') >= q.since) && (!q.until || (i.at ?? '') < q.until)

export async function lifeSearch(raw: unknown): Promise<LifeHit[]> {
  const q = (typeof raw === 'string' ? { query: raw } : (raw ?? {})) as LifeQuery
  const query = String(q.query ?? '').trim()
  const limit = Math.max(1, Math.min(50, Number(q.limit) || 10))
  const mode = q.mode ?? 'auto'
  const s = db()
  const hits: LifeHit[] = []
  if (mode !== 'meaning' || !query) for (const h of s.search({ ...q, query, limit })) hits.push({ ...h.item, snippet: h.snippet, match: 'words' })
  if (query && (mode === 'meaning' || (mode === 'auto' && hits.length < Math.min(limit, 5)))) {
    const seen = new Set(hits.map((h) => h.uid))
    const found = await meaning(query, limit * 3).catch((e) => {
      if (mode === 'meaning') throw e
      return []
    })
    const items = new Map(s.get(found.map((f) => f.uid)).map((i) => [i.uid, i]))
    for (const f of found) {
      const item = items.get(f.uid)
      if (!item || seen.has(f.uid) || !inRange(item, q) || hits.length >= limit) continue
      seen.add(f.uid)
      hits.push({ ...item, snippet: f.snippet, match: 'meaning' })
    }
  }
  return hits
}

export const lifeStore = (): LifeStore => db()

export const lifeGet = (uids: unknown): LifeItem[] => db().get((Array.isArray(uids) ? uids : [uids]).map(String))

const launchArgs = ['-na', 'Brave Browser', '--args', `--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check', 'https://x.com/i/flow/login']

export async function xSignIn(): Promise<{ opened: boolean; front: boolean; note: string }> {
  const exe = browser()
  if (!exe) throw new Error('Signing in to X for the sync needs Brave Browser on this Mac (/Applications/Brave Browser.app)')
  const pid = profilePid()
  mkdirSync(PROFILE, { recursive: true })
  try {
    await run('/usr/bin/open', launchArgs, { timeout: 20_000 })
  } catch (e) {
    throw new Error(`Couldn’t start Brave for the X sign-in: ${(e as Error).message.split('\n')[0]}`)
  }
  status.signInAt = Date.now()
  if (pid === null) return { opened: true, front: true, note: 'Sign-in window open: finish signing in to X there, then close it, and the sync starts.' }
  await sleep(1_500)
  await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', FRONT_JXA, String(pid)], { timeout: 10_000 }).catch(() => null)
  return { opened: false, front: true, note: 'Sign-in window brought to the front: finish signing in to X there, then close it, and the sync starts.' }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const BRAVE_DATA = join(homedir(), 'Library', 'Application Support', 'BraveSoftware', 'Brave-Browser')
const X_HOSTS = ['.x.com', 'x.com', '.twitter.com', 'twitter.com']

const cookieFile = (dir: string): string | null => [join(dir, 'Network', 'Cookies'), join(dir, 'Cookies')].find((f) => existsSync(f)) ?? null

function readXCookies(file: string): { rows: ChromeCookieRow[]; version: number } {
  const tmp = mkdtempSync(join(tmpdir(), 'life-cookies-'))
  try {
    const copy = join(tmp, 'Cookies')
    copyFileSync(file, copy)
    if (existsSync(`${file}-journal`)) copyFileSync(`${file}-journal`, `${copy}-journal`)
    const db = new DatabaseSync(copy, { readOnly: true })
    try {
      const marks = X_HOSTS.map(() => '?').join(', ')
      const select = db.prepare(`SELECT * FROM cookies WHERE host_key IN (${marks})`)
      select.setReadBigInts(true)
      const rows = select.all(...X_HOSTS) as unknown as ChromeCookieRow[]
      const version = Number((db.prepare(`SELECT value FROM meta WHERE key = 'version'`).get() as { value?: string } | undefined)?.value ?? 0)
      return { rows, version }
    } finally {
      db.close()
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

let braveKey: string | null = null

async function braveCookies(): Promise<{ profile: string; cookies: PlainCookie[] }> {
  const profiles = existsSync(BRAVE_DATA) ? readdirSync(BRAVE_DATA).filter((d) => d === 'Default' || d.startsWith('Profile ')) : []
  const found = profiles
    .map((name) => ({ name, file: cookieFile(join(BRAVE_DATA, name)) }))
    .filter((p): p is { name: string; file: string } => p.file !== null)
    .map((p) => ({ ...p, ...readXCookies(p.file) }))
    .find((p) => p.rows.some((r) => r.name === 'auth_token'))
  if (!found) throw new Error('None of your Brave profiles is signed in to X: sign in to x.com in Brave, or use Sign in to X')
  if (!braveKey) {
    const r = await run('security', ['find-generic-password', '-w', '-s', 'Brave Safe Storage'], { timeout: 120_000 }).catch((e: Error) => {
      throw new Error(`Couldn’t read Brave’s cookie key from the keychain: allow it when macOS asks (${e.message.split('\n')[0]})`)
    })
    braveKey = r.stdout.trim()
  }
  const cookies = chromeCookies(found.rows, braveKey, found.version)
  if (!cookies.some((c) => c.name === 'auth_token' && c.value)) {
    braveKey = null
    throw new Error('Couldn’t decrypt your Brave sign-in for X: use Sign in to X instead')
  }
  return { profile: found.name, cookies }
}

export async function useBraveSession(): Promise<{ profile: string; cookies: number; note: string }> {
  if (!browser()) throw new Error('Using your Brave sign-in needs Brave Browser on this Mac')
  const found = await braveCookies()
  db().setMeta('x.session', 'brave')
  const pid = profilePid()
  if (pid !== null && !syncBusy()) await closeProfile(pid)
  mkdirSync(PROFILE, { recursive: true })
  status.signedIn = null
  setTimeout(() => void syncX().catch((e) => console.error('life sync:', (e as Error).message)), 1_000)
  return { profile: found.profile, cookies: found.cookies.length, note: `Using your Brave sign-in (profile “${found.profile}”): the sync starts now.` }
}

type Page = {
  on(e: 'response', f: (r: { url(): string; json(): Promise<unknown> }) => void): void
  off(e: 'response', f: (r: { url(): string; json(): Promise<unknown> }) => void): void
  goto(url: string, o: unknown): Promise<unknown>
  url(): string
  evaluate<T>(f: () => T): Promise<T>
  waitForTimeout(ms: number): Promise<void>
  screenshot(o: { path: string }): Promise<unknown>
}

class SignedOut extends Error {}

async function captureFeed(page: Page, feed: string, url: string, op: 'Likes' | 'Bookmarks', deep: boolean): Promise<{ added: number; pages: number; ended: boolean; cut: boolean }> {
  const s = db()
  const queue: unknown[] = []
  let wake: (() => void) | null = null
  const onResponse = (r: { url(): string; json(): Promise<unknown> }) => {
    if (timelineOp(r.url()) !== op) return
    r.json()
      .then((j) => {
        queue.push(j)
        wake?.()
      })
      .catch(() => {})
  }
  const next = (ms: number) =>
    new Promise<unknown>((res) => {
      if (queue.length) return res(queue.shift())
      const t = setTimeout(() => {
        wake = null
        res(null)
      }, ms)
      wake = () => {
        clearTimeout(t)
        wake = null
        res(queue.shift())
      }
    })
  page.on('response', onResponse)
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    let added = 0
    let pages = 0
    let empty = 0
    let more = false
    let stalls = 0
    for (;;) {
      const json = await next(pages === 0 ? 30_000 : 12_000)
      if (!json) {
        if (pages === 0 && /\/(login|i\/flow\/login|logout)/.test(page.url())) throw new SignedOut()
        if (pages === 0) {
          const out = await page.evaluate(() => !!document.querySelector('[data-testid="loginButton"], [data-testid="login"], a[href="/login"]'))
          if (out) throw new SignedOut()
          throw new Error(`X’s ${op} page loaded no ${op.toLowerCase()} within 30 s`)
        }
        if (more && ++stalls <= 3) {
          await page.evaluate(() => window.scrollBy(0, -1_500))
          await sleep(800)
          await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
          continue
        }
        return { added, pages, ended: !more, cut: more }
      }
      stalls = 0
      pages++
      const { tweets, bottom } = parseTimeline(json)
      more = tweets.length > 0 && !!bottom
      const known = s.knownFull(feed, tweets.map((t: XTweet) => t.id))
      const r = s.addTweets(feed, tweets)
      added += r.added
      if (!tweets.length && ++empty >= 2) return { added, pages, ended: true, cut: false }
      if (tweets.length) empty = 0
      if (!deep && tweets.length && known === tweets.length) return { added, pages, ended: false, cut: false }
      if (pages >= (deep ? BACKFILL_PAGES : PAGES)) return { added, pages, ended: false, cut: false }
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
      await sleep(1_200 + Math.random() * 1_300)
    }
  } finally {
    page.off('response', onResponse)
  }
}

async function handleOf(page: Page): Promise<string | null> {
  const href = await page.evaluate(() => document.querySelector('a[data-testid="AppTabBar_Profile_Link"]')?.getAttribute('href') ?? null)
  return href ? href.replace(/^\//, '') || null : null
}

export async function syncX(only?: unknown): Promise<{ feed: string; added?: number; pages?: number; error?: string }[]> {
  const exe = browser()
  if (!exe) throw new Error('The X sync needs Brave Browser on this Mac')
  if (!existsSync(PROFILE)) throw new Error('Sign in to X for the sync first (Tools → Life data → Sign in to X)')
  if (status.running) throw new Error(`A sync is already running (${status.running})`)
  const s = db()
  const feeds = LIFE_FEEDS.filter((f) => !only || f.feed === only)
  status.running = feeds[0].feed
  if (!takeLock()) {
    status.running = null
    throw new Error('A sync is already running in another Neurath on this Mac')
  }
  const out: { feed: string; added?: number; pages?: number; error?: string }[] = []
  let ctx: { pages(): Page[]; newPage(): Promise<Page>; close(): Promise<void>; addCookies(c: PlainCookie[]): Promise<void> } | null = null
  let launched: number | null = null
  try {
    const left = profilePid()
    if (left !== null) {
      if (!(await isHeadless(left))) throw new Error('The X sign-in window is still open: close it, and the sync runs')
      await closeProfile(left)
    }
    const { chromium } = createRequire(__filename)('playwright-core') as { chromium: { launchPersistentContext(dir: string, o: unknown): Promise<typeof ctx> } }
    const version = (await run(exe, ['--version']).catch(() => ({ stdout: '' }))).stdout
    const major = /(\d+)\.\d+\.\d+\.\d+/.exec(version)?.[1] ?? '140'
    ctx = await chromium.launchPersistentContext(PROFILE, cappedOptions({
      executablePath: exe,
      headless: true,
      ignoreDefaultArgs: ['--use-mock-keychain', '--enable-automation', '--password-store=basic'],
      args: ['--disable-blink-features=AutomationControlled', '--no-first-run'],
      userAgent: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
      viewport: { width: 1100, height: 1800 }
    }))
    launched = profilePid()
    if (s.meta('x.session') === 'brave') {
      try {
        const now = Date.now() / 1000
        await ctx!.addCookies((await braveCookies()).cookies.filter((c) => c.expires === -1 || c.expires > now))
      } catch (e) {
        const error = (e as Error).message.split('\n')[0]
        for (const { feed } of feeds) {
          s.recordRun(feed, new Date().toISOString(), { error })
          out.push({ feed, error })
        }
        return out
      }
    }
    const page = ctx!.pages()[0] ?? (await ctx!.newPage())
    for (const { feed } of feeds) {
      status.running = feed
      const at = new Date().toISOString()
      const redoCutBookmarks = feed === 'x.bookmarks' && s.meta('x.bookmarks.backfill') !== '2'
      const deep = !s.run(feed).backfilled || redoCutBookmarks
      try {
        let url = 'https://x.com/i/bookmarks'
        if (feed === 'x.likes') {
          let handle = s.meta('x.handle')
          if (!handle) {
            await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 45_000 })
            await page.waitForTimeout(4_000)
            handle = await handleOf(page)
            if (handle) s.setMeta('x.handle', handle)
          }
          if (!handle) throw new Error('Couldn’t tell which X account is signed in')
          url = `https://x.com/${handle}/likes`
        }
        const r = await captureFeed(page, feed, url, feed === 'x.likes' ? 'Likes' : 'Bookmarks', deep)
        status.signedIn = true
        s.setMeta('x.signedIn', '1')
        s.recordRun(feed, at, { added: r.added, backfilled: deep && !r.cut })
        if (deep && !r.cut && feed === 'x.bookmarks') s.setMeta('x.bookmarks.backfill', '2')
        out.push({ feed, added: r.added, pages: r.pages })
      } catch (e) {
        const signedOut = e instanceof SignedOut
        if (signedOut) {
          status.signedIn = false
          s.setMeta('x.signedIn', '0')
        }
        if (!signedOut) await page.screenshot({ path: join(ROOT, 'sync-error.png') }).catch(() => {})
        const error = signedOut ? 'Not signed in to X: use Sign in to X' : (e as Error).message.split('\n')[0]
        s.recordRun(feed, at, { error })
        out.push({ feed, error })
        if (signedOut) break
      }
    }
  } finally {
    if (ctx) await Promise.race([ctx.close().catch(() => {}), sleep(15_000)])
    if (launched !== null && profilePid() === launched) await closeProfile(launched)
    status.running = null
    dropLock()
    try {
      writeCorpus()
    } catch (e) {
      console.error('life corpus:', e)
    }
  }
  return out
}

const AVATAR_RETRY_MS = 7 * 24 * 3600_000
let avatarsBusy = false

async function fetchImage(url: string): Promise<string> {
  const r = await fetch(url, { signal: AbortSignal.timeout(15_000) })
  if (!r.ok) throw new Error(`picture ${r.status}`)
  const type = r.headers.get('content-type') ?? 'image/jpeg'
  if (!type.startsWith('image/')) throw new Error(`picture is ${type}`)
  const buf = Buffer.from(await r.arrayBuffer())
  if (buf.length > 200_000) throw new Error('picture too large')
  return `data:${type};base64,${buf.toString('base64')}`
}

export async function backfillAvatars(limit = 60): Promise<{ cached: number; failed: number }> {
  if (avatarsBusy) return { cached: 0, failed: 0 }
  avatarsBusy = true
  let cached = 0
  let failed = 0
  try {
    const todo = db().avatarsMissing(new Date(Date.now() - AVATAR_RETRY_MS).toISOString(), limit)
    for (const a of todo) {
      let url = a.url ? biggerAvatar(a.url) : null
      try {
        if (!url) {
          const r = await fetch(`https://cdn.syndication.twimg.com/tweet-result?id=${a.id}&token=${syndicationToken(a.id)}`, { signal: AbortSignal.timeout(15_000) })
          url = r.ok ? syndicationAvatar(await r.json()) : null
          if (!url) throw new Error(`no picture for tweet ${a.id} (${r.status})`)
        }
        db().setAvatar(a.handle, new Date().toISOString(), { url, image: await fetchImage(url), error: null })
        cached++
      } catch (e) {
        db().setAvatar(a.handle, new Date().toISOString(), { url, image: null, error: (e as Error).message })
        failed++
      }
      await new Promise((r) => setTimeout(r, 1_000))
    }
  } finally {
    avatarsBusy = false
  }
  return { cached, failed }
}

let fillBusy = false

export async function fillArchiveTweets(limit = 300): Promise<{ filled: number; failed: number }> {
  if (fillBusy) return { filled: 0, failed: 0 }
  fillBusy = true
  let filled = 0
  let failed = 0
  try {
    for (const row of db().unfilled(new Date(Date.now() - AVATAR_RETRY_MS).toISOString(), limit)) {
      const at = new Date().toISOString()
      try {
        const r = await fetch(`https://cdn.syndication.twimg.com/tweet-result?id=${row.id}&token=${syndicationToken(row.id)}`, { signal: AbortSignal.timeout(15_000) })
        if (r.status === 429) break
        const t = r.ok ? parseSyndication(await r.json()) : null
        if (!t) throw new Error(`tweet ${r.status === 404 ? 'deleted or private' : `not readable (${r.status})`}`)
        db().addTweets(row.feed || 'x.likes', [t])
        db().setFillTried(row.uid, at, null)
        filled++
      } catch (e) {
        db().setFillTried(row.uid, at, (e as Error).message)
        failed++
      }
      await new Promise((r) => setTimeout(r, 1_000))
    }
  } finally {
    fillBusy = false
  }
  return { filled, failed }
}

export function startLifeSync(): void {
  const avatars = () =>
    void fillArchiveTweets()
      .then(() => backfillAvatars())
      .catch((e) => console.error('life fill:', (e as Error).message))
  setTimeout(avatars, 90_000).unref()
  setInterval(avatars, EVERY_MIN * 60_000).unref()
  if (!browser()) return
  let signInWasOpen = false
  const due = () => {
    status.nextRun = Date.now() + EVERY_MIN * 60_000
    if (!existsSync(PROFILE) || syncBusy()) return
    void syncX().catch((e) => console.error('life sync:', (e as Error).message))
  }
  status.nextRun = Date.now() + 60_000
  setTimeout(due, 60_000).unref()
  setInterval(due, EVERY_MIN * 60_000).unref()
  let looks = 0
  setInterval(() => {
    void (async () => {
      const pid = profilePid()
      let signInOpen = false
      if (pid !== null) {
        const busy = syncBusy()
        const headless = !busy && (await isHeadless(pid))
        signInOpen = !busy && !headless
        const windows = signInOpen ? await browserWindows(pid) : null
        const act = lingerAction({ syncBusy: busy, headless, windows, looks, sinceSignInMs: Date.now() - status.signInAt })
        looks = act.looks
        if (act.kill && !syncBusy()) {
          await closeProfile(pid)
          signInOpen = signInOpen && profileOpen()
        }
      }
      if (signInWasOpen && !signInOpen && !syncBusy()) void syncX().catch((e) => console.error('life sync:', (e as Error).message))
      signInWasOpen = signInOpen
    })()
  }, 15_000).unref()
}
