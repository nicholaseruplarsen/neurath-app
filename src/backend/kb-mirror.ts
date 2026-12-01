import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { KbIndex, KbPost } from '../shared/kb'

const CHUNK = 20
const DATA_REFRESH_MS = 60_000

export interface KbDataFile {
  path: string
  text: string
  type: string
}

export const kbDataKey = (path: unknown): string => `data/${String(path ?? '').replace(/^\/+/, '').replace(/^data\//, '')}`
export function kbDataRefs(raw: string): string[] {
  const out = new Set<string>()
  for (const m of raw.matchAll(/^\s*data:\s*["']?(data\/[^\s"']+\.(?:csv|tsv|json|jsonl))["']?\s*$/gim)) out.add(kbDataKey(m[1]))
  return [...out]
}

export class KbMirror {
  private posts = new Map<string, KbPost>()
  private data = new Map<string, KbDataFile & { at: number }>()
  private dataFilling: Promise<void> | null = null
  private dataRefreshing = new Set<string>()
  private loaded = false
  private syncing: Promise<void> | null = null
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private comments = new Map<string, { at: number | null; list: unknown[] } | null>()
  private commentCounts = new Map<string, { n: number; at: number | null }>()
  private commentsFilling: Promise<void> | null = null

  constructor(private readonly file: string) {}

  private load(): void {
    if (this.loaded) return
    this.loaded = true
    try {
      if (!existsSync(this.file)) return
      const got = JSON.parse(readFileSync(this.file, 'utf8')) as { posts?: KbPost[]; data?: KbDataFile[]; comments?: { post: string; at: number | null; list: unknown[] }[] }
      for (const p of got.posts ?? []) if (p?.id) this.posts.set(p.id, p)
      for (const d of got.data ?? []) if (d?.path && typeof d.text === 'string') this.data.set(d.path, { ...d, at: 0 })
      for (const c of got.comments ?? []) if (c?.post && Array.isArray(c.list)) this.comments.set(c.post, { at: c.at ?? null, list: c.list })
    } catch (e) {
      console.warn('[neurath] kb mirror unreadable, starting empty:', (e as Error).message)
    }
  }

  get(id: unknown): KbPost | null {
    this.load()
    return this.posts.get(String(id ?? '')) ?? null
  }

  put(post: unknown): void {
    const p = post as KbPost | null
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || typeof p.raw !== 'string') return
    this.load()
    this.posts.set(p.id, p)
    this.saveSoon()
  }

  forget(id: unknown): void {
    this.load()
    const key = String(id ?? '')
    if (this.posts.delete(key) || this.data.delete(kbDataKey(key))) this.saveSoon()
  }

  getData(path: unknown, fetch: (path: string) => Promise<unknown>): KbDataFile | null {
    this.load()
    const key = kbDataKey(path)
    const have = this.data.get(key)
    if (!have) return null
    if (Date.now() - have.at > DATA_REFRESH_MS && !this.dataRefreshing.has(key)) {
      this.dataRefreshing.add(key)
      void fetch(key).then((d) => this.putData(d), () => undefined).finally(() => this.dataRefreshing.delete(key))
    }
    return { path: have.path, text: have.text, type: have.type }
  }

  putData(file: unknown): void {
    const d = file as KbDataFile | null
    if (!d || typeof d !== 'object' || typeof d.path !== 'string' || typeof d.text !== 'string') return
    this.load()
    const key = kbDataKey(d.path)
    const had = this.data.get(key)
    this.data.set(key, { path: d.path, text: d.text, type: String(d.type ?? ''), at: Date.now() })
    if (had?.text !== d.text) this.saveSoon()
  }

  fillData(fetch: (path: string) => Promise<unknown>): void {
    if (this.dataFilling) return
    this.load()
    const want = new Set<string>()
    for (const p of this.posts.values()) for (const k of kbDataRefs(p.raw)) if (!this.data.has(k)) want.add(k)
    if (!want.size) return
    this.dataFilling = (async () => {
      for (const k of want) {
        try {
          this.putData(await fetch(k))
        } catch (e) {
          if (!/No data file|isn.t a data file/.test((e as Error).message)) return console.warn('[neurath] kb mirror data fill paused:', (e as Error).message)
        }
      }
    })().finally(() => (this.dataFilling = null))
  }

  getComments(post: string): unknown[] | null {
    this.load()
    const have = this.comments.get(post)
    if (have !== undefined) return have ? have.list : null
    return this.commentCounts.get(post)?.n === 0 ? [] : null
  }

  putComments(post: string, list: unknown): void {
    if (!post || !Array.isArray(list)) return
    this.load()
    const at = this.commentCounts.get(post)?.at ?? null
    const had = this.comments.get(post)
    this.comments.set(post, { at, list })
    if (!had || JSON.stringify(had.list) !== JSON.stringify(list)) this.saveSoon()
  }

  forgetComments(post: unknown): void {
    if (typeof post !== 'string' || !post) return
    this.load()
    this.comments.set(post, null)
  }

  syncComments(index: KbIndex | null, fetch: (post: string) => Promise<unknown>): void {
    if (!index || index.error) return
    this.load()
    const counted = index.posts.filter((p) => typeof p.comments === 'number')
    if (!counted.length) return
    this.commentCounts = new Map(counted.map((p) => [p.id, { n: p.comments as number, at: p.commentsAt ?? null }]))
    let dropped = false
    for (const [post, e] of [...this.comments]) {
      const c = this.commentCounts.get(post)
      if (!c || (c.n === 0 && e && e.at !== c.at)) dropped = this.comments.delete(post) || dropped
    }
    if (dropped) this.saveSoon()
    if (this.commentsFilling) return
    const stale = counted.filter((p) => (p.comments as number) > 0 && this.comments.get(p.id)?.at !== (p.commentsAt ?? null)).map((p) => p.id)
    if (!stale.length) return
    this.commentsFilling = (async () => {
      for (const post of stale) {
        try {
          await fetch(post)
        } catch (e) {
          return console.warn('[neurath] kb mirror comments fill paused:', (e as Error).message)
        }
      }
    })().finally(() => (this.commentsFilling = null))
  }

  sync(index: KbIndex | null, readMany: (ids: string[]) => Promise<Record<string, unknown>>, fetchData?: (path: string) => Promise<unknown>): void {
    if (!index || index.error || !index.posts.length || this.syncing) return
    this.load()
    const want = new Set(index.posts.map((p) => p.id))
    let dropped = false
    for (const id of [...this.posts.keys()]) if (!want.has(id)) dropped = this.posts.delete(id) || dropped
    if (dropped) this.saveSoon()
    const stale = index.posts.filter((p) => {
      const have = this.posts.get(p.id)
      return !have || have.updated !== p.updated
    }).map((p) => p.id)
    if (!stale.length) return void (fetchData && this.fillData(fetchData))
    this.syncing = (async () => {
      for (let i = 0; i < stale.length; i += CHUNK) {
        try {
          const got = await readMany(stale.slice(i, i + CHUNK))
          for (const v of Object.values(got)) this.put(v)
        } catch (e) {
          console.warn('[neurath] kb mirror fill paused:', (e as Error).message)
          return
        }
      }
      if (fetchData) this.fillData(fetchData)
    })().finally(() => (this.syncing = null))
  }

  private saveSoon(): void {
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      const tmp = `${this.file}.tmp`
      void mkdir(dirname(this.file), { recursive: true })
        .then(() => writeFile(tmp, JSON.stringify({ posts: [...this.posts.values()], data: [...this.data.values()].map(({ path, text, type }) => ({ path, text, type })), comments: [...this.comments].flatMap(([post, e]) => (e ? [{ post, at: e.at, list: e.list }] : [])) })))
        .then(() => rename(tmp, this.file))
        .catch((e: Error) => console.warn('[neurath] kb mirror not saved:', e.message))
    }, 2_000)
  }
}
