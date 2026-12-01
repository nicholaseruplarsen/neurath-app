import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { LifeItem, LifeQuoted } from '../shared/life'
import { ftsQuery, type XTweet } from './life-x'

export interface FeedRun {
  feed: string
  lastRun: string | null
  lastOk: string | null
  lastAdded: number | null
  error: string | null
  backfilled: boolean
}

interface Row {
  uid: string
  source: string
  id: string
  url: string
  author: string | null
  author_name: string | null
  text: string
  at: string | null
  data: string
  full: number
}

export class LifeStore {
  readonly db: DatabaseSync
  constructor(readonly path: string) {
    mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS items (uid TEXT PRIMARY KEY, source TEXT NOT NULL, id TEXT NOT NULL, url TEXT NOT NULL, author TEXT, author_name TEXT,
        text TEXT NOT NULL DEFAULT '', at TEXT, data TEXT NOT NULL DEFAULT '{}', full INTEGER NOT NULL DEFAULT 0, updated TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS items_at ON items (source, at);
      CREATE TABLE IF NOT EXISTS memberships (uid TEXT NOT NULL, feed TEXT NOT NULL, seen TEXT NOT NULL, PRIMARY KEY (uid, feed));
      CREATE INDEX IF NOT EXISTS memberships_feed ON memberships (feed, seen);
      CREATE TABLE IF NOT EXISTS runs (feed TEXT PRIMARY KEY, last_run TEXT, last_ok TEXT, last_added INTEGER, error TEXT, backfilled INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS avatars (handle TEXT PRIMARY KEY, url TEXT, image TEXT, tried TEXT NOT NULL, error TEXT);
      CREATE TABLE IF NOT EXISTS fills (uid TEXT PRIMARY KEY, tried TEXT NOT NULL, error TEXT);
      CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5 (author, text, quoted, tokenize = 'unicode61 remove_diacritics 2');
      CREATE TABLE IF NOT EXISTS metric_days (metric TEXT NOT NULL, day TEXT NOT NULL, value REAL NOT NULL, top TEXT, updated TEXT NOT NULL, PRIMARY KEY (metric, day));
    `)
  }

  putDays(metric: string, from: string, rows: { day: string; value: number; top?: unknown }[], at = new Date().toISOString()): void {
    const del = this.db.prepare('DELETE FROM metric_days WHERE metric = ? AND day >= ?')
    const put = this.db.prepare('INSERT OR REPLACE INTO metric_days (metric, day, value, top, updated) VALUES (?, ?, ?, ?, ?)')
    this.db.exec('BEGIN')
    try {
      del.run(metric, from)
      for (const r of rows) put.run(metric, r.day, r.value, r.top ? JSON.stringify(r.top) : null, at)
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  days(since: string): { metric: string; day: string; value: number; top: string | null }[] {
    return this.db.prepare('SELECT metric, day, value, top FROM metric_days WHERE day >= ? ORDER BY day').all(since) as { metric: string; day: string; value: number; top: string | null }[]
  }

  seenTimes(feed: string, sinceIso: string): { first: string | null; times: string[] } {
    const first = (this.db.prepare('SELECT MIN(seen) AS s FROM memberships WHERE feed = ?').get(feed) as { s: string | null }).s
    const times = (this.db.prepare('SELECT seen FROM memberships WHERE feed = ? AND seen >= ?').all(feed, sinceIso) as { seen: string }[]).map((r) => r.seen)
    return { first, times }
  }

  close(): void {
    this.db.close()
  }

  meta(key: string): string | null {
    return (this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null
  }

  setMeta(key: string, value: string | null): void {
    if (value === null) this.db.prepare('DELETE FROM meta WHERE key = ?').run(key)
    else this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value)
  }

  addTweets(feed: string, tweets: XTweet[], seen = new Date().toISOString()): { added: number; known: number; filled: number } {
    const getFull = this.db.prepare('SELECT full FROM items WHERE uid = ?')
    const rowid = this.db.prepare('SELECT rowid AS r FROM items WHERE uid = ?')
    const upsert = this.db.prepare(`INSERT INTO items (uid, source, id, url, author, author_name, text, at, data, full, updated) VALUES (?, 'x', ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (uid) DO UPDATE SET url = excluded.url, author = excluded.author, author_name = excluded.author_name, text = excluded.text, at = excluded.at, data = excluded.data, full = excluded.full, updated = excluded.updated`)
    const delFts = this.db.prepare('DELETE FROM items_fts WHERE rowid = ?')
    const addFts = this.db.prepare('INSERT INTO items_fts (rowid, author, text, quoted) VALUES (?, ?, ?, ?)')
    const member = this.db.prepare('INSERT OR IGNORE INTO memberships (uid, feed, seen) VALUES (?, ?, ?)')
    let added = 0
    let known = 0
    let filled = 0
    this.db.exec('BEGIN')
    try {
      for (const t of tweets) {
        const uid = `x:${t.id}`
        const had = getFull.get(uid) as { full: number } | undefined
        if (!had || t.full) {
          if (had && !had.full) filled++
          const stats = t.stats && Object.values(t.stats).some((v) => v !== undefined) ? t.stats : null
          const data = JSON.stringify({ media: t.media, quoted: t.quoted, ...(stats ? { stats } : {}), ...(t.card ? { card: t.card } : {}), ...(t.avatar ? { avatar: t.avatar } : {}), ...(t.verified ? { verified: t.verified } : {}) })
          upsert.run(uid, t.id, t.url, t.author, t.authorName, t.text, t.at, data, t.full ? 1 : 0, seen)
          const r = Number((rowid.get(uid) as { r: number }).r)
          delFts.run(r)
          addFts.run(r, [t.author, t.authorName].filter(Boolean).join(' '), t.text, t.quoted ? `${t.quoted.author ?? ''} ${t.quoted.text}` : '')
        }
        const r = member.run(uid, feed, seen)
        if (Number(r.changes) > 0) added++
        else if (had?.full) known++
      }
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
    return { added, known, filled }
  }

  knownFull(feed: string, ids: string[]): number {
    if (!ids.length) return 0
    const q = this.db.prepare(`SELECT COUNT(*) AS n FROM memberships m JOIN items i ON i.uid = m.uid WHERE m.feed = ? AND i.full = 1 AND m.uid IN (${ids.map(() => '?').join(',')})`)
    return Number((q.get(feed, ...ids.map((id) => `x:${id}`)) as { n: number }).n)
  }

  counts(): { feed: string; count: number; full: number }[] {
    return this.db.prepare('SELECT m.feed AS feed, COUNT(*) AS count, SUM(i.full) AS full FROM memberships m JOIN items i ON i.uid = m.uid GROUP BY m.feed').all() as { feed: string; count: number; full: number }[]
  }

  oldest(): string | null {
    return (this.db.prepare('SELECT MIN(at) AS at FROM items WHERE at IS NOT NULL').get() as { at: string | null }).at ?? null
  }

  total(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM items').get() as { n: number }).n)
  }

  run(feed: string): FeedRun {
    const r = this.db.prepare('SELECT * FROM runs WHERE feed = ?').get(feed) as { last_run: string | null; last_ok: string | null; last_added: number | null; error: string | null; backfilled: number } | undefined
    return { feed, lastRun: r?.last_run ?? null, lastOk: r?.last_ok ?? null, lastAdded: r?.last_added ?? null, error: r?.error ?? null, backfilled: !!r?.backfilled }
  }

  recordRun(feed: string, at: string, result: { added: number; backfilled?: boolean } | { error: string }): void {
    const prev = this.run(feed)
    const ok = 'added' in result
    this.db
      .prepare('INSERT INTO runs (feed, last_run, last_ok, last_added, error, backfilled) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (feed) DO UPDATE SET last_run = excluded.last_run, last_ok = excluded.last_ok, last_added = excluded.last_added, error = excluded.error, backfilled = excluded.backfilled')
      .run(feed, at, ok ? at : prev.lastOk, ok ? result.added : prev.lastAdded, ok ? null : result.error, (ok && result.backfilled) || prev.backfilled ? 1 : 0)
  }

  avatarsMissing(retryBefore: string, limit: number): { handle: string; url: string | null; id: string }[] {
    return this.db
      .prepare(
        `WITH a AS (SELECT lower(author) AS handle, json_extract(data, '$.avatar') AS url, id FROM items WHERE author IS NOT NULL
           UNION ALL SELECT lower(json_extract(data, '$.quoted.author')), json_extract(data, '$.quoted.avatar'), json_extract(data, '$.quoted.id') FROM items WHERE json_extract(data, '$.quoted.author') IS NOT NULL)
         SELECT a.handle AS handle, MAX(a.url) AS url, MAX(a.id) AS id FROM a LEFT JOIN avatars v ON v.handle = a.handle
         WHERE v.handle IS NULL OR (v.image IS NULL AND v.tried < ?) GROUP BY a.handle LIMIT ?`
      )
      .all(retryBefore, limit) as { handle: string; url: string | null; id: string }[]
  }

  unfilled(retryBefore: string, limit: number): { uid: string; id: string; feed: string }[] {
    return this.db
      .prepare(
        `SELECT i.uid AS uid, i.id AS id, (SELECT feed FROM memberships m WHERE m.uid = i.uid ORDER BY seen LIMIT 1) AS feed FROM items i LEFT JOIN fills f ON f.uid = i.uid
         WHERE i.source = 'x' AND (i.full = 0 OR i.author IS NULL) AND (f.uid IS NULL OR f.tried < ?) ORDER BY i.at DESC LIMIT ?`
      )
      .all(retryBefore, limit) as { uid: string; id: string; feed: string }[]
  }

  setFillTried(uid: string, at: string, error: string | null): void {
    this.db.prepare('INSERT INTO fills (uid, tried, error) VALUES (?, ?, ?) ON CONFLICT (uid) DO UPDATE SET tried = excluded.tried, error = excluded.error').run(uid, at, error)
  }

  setAvatar(handle: string, at: string, r: { url: string | null; image: string | null; error: string | null }): void {
    this.db
      .prepare('INSERT INTO avatars (handle, url, image, tried, error) VALUES (?, ?, ?, ?, ?) ON CONFLICT (handle) DO UPDATE SET url = excluded.url, image = COALESCE(excluded.image, avatars.image), tried = excluded.tried, error = excluded.error')
      .run(handle.toLowerCase(), r.url, r.image, at, r.error)
  }

  private avatar(handle: string | null, fallback?: string): string | undefined {
    if (!handle) return fallback
    const row = this.db.prepare('SELECT image FROM avatars WHERE handle = ?').get(handle.toLowerCase()) as { image: string | null } | undefined
    return row?.image || fallback
  }

  private item(r: Row): LifeItem {
    const data = JSON.parse(r.data || '{}') as { media?: LifeItem['media']; quoted?: LifeQuoted | null; stats?: LifeItem['stats']; card?: LifeItem['card']; avatar?: string; verified?: LifeItem['verified'] }
    data.avatar = this.avatar(r.author, data.avatar)
    if (data.quoted) {
      const qa = this.avatar(data.quoted.author, data.quoted.avatar)
      if (qa) data.quoted = { ...data.quoted, avatar: qa }
    }
    const feeds = this.db.prepare('SELECT feed, seen FROM memberships WHERE uid = ? ORDER BY seen').all(r.uid) as { feed: string; seen: string }[]
    return { uid: r.uid, source: r.source, id: r.id, url: r.url, author: r.author, authorName: r.author_name, text: r.text, at: r.at, media: data.media ?? [], quoted: data.quoted ?? null, ...(data.stats ? { stats: data.stats } : {}), ...(data.card ? { card: data.card } : {}), ...(data.avatar ? { avatar: data.avatar } : {}), ...(data.verified ? { verified: data.verified } : {}), feeds, full: !!r.full }
  }

  get(uids: string[]): LifeItem[] {
    if (!uids.length) return []
    const rows = this.db.prepare(`SELECT * FROM items WHERE uid IN (${uids.map(() => '?').join(',')})`).all(...uids) as unknown as Row[]
    const by = new Map(rows.map((r) => [r.uid, this.item(r)]))
    return uids.map((u) => by.get(u)).filter((x): x is LifeItem => !!x)
  }

  search(q: { query: string; feed?: string; author?: string; since?: string; until?: string; limit?: number; sort?: 'recent' | 'relevant' }):{ item: LifeItem; snippet: string }[] {
    const match = ftsQuery(q.query)
    const where: string[] = []
    const args: (string | number)[] = []
    if (match) {
      where.push('items_fts MATCH ?')
      args.push(match)
    }
    if (q.feed) {
      where.push('EXISTS (SELECT 1 FROM memberships m WHERE m.uid = i.uid AND m.feed = ?)')
      args.push(q.feed)
    }
    if (q.author) {
      where.push('lower(i.author) = ?')
      args.push(q.author.replace(/^@/, '').toLowerCase())
    }
    if (q.since) {
      where.push('i.at >= ?')
      args.push(q.since)
    }
    if (q.until) {
      where.push('i.at < ?')
      args.push(q.until)
    }
    const limit = Math.max(1, Math.min(100, Number(q.limit) || 10))
    const sql = `SELECT i.*, ${match ? "snippet(items_fts, 1, '[', ']', '…', 24)" : 'substr(i.text, 1, 200)'} AS snip FROM items_fts f JOIN items i ON i.rowid = f.rowid
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ${!match ? 'i.at DESC' : q.sort === 'relevant' ? 'bm25(items_fts, 2.0, 1.0, 0.5), i.at DESC' : 'i.at DESC, bm25(items_fts, 2.0, 1.0, 0.5)'} LIMIT ${limit}`
    const rows = this.db.prepare(sql).all(...args) as unknown as (Row & { snip: string })[]
    return rows.map((r) => ({ item: this.item(r), snippet: r.snip }))
  }

  each(source: string, after = ''): Row[] {
    return this.db.prepare('SELECT * FROM items WHERE source = ? AND updated > ? ORDER BY updated').all(source, after) as unknown as Row[]
  }
}
