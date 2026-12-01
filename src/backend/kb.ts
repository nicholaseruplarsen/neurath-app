import { execFile } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, extname, join, normalize, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { KB_CHAT_TRAILER, type KbCommit, type KbHit, type KbIndex, type KbMeta, type KbPost, type KbPostInfo, type KbStamp, type KbWriteResult } from '../shared/kb'

const run = promisify(execFile)
const POSTS = 'posts'
const FILE = 'index.md'
const MAX_POST = 2_000_000
const READ_MANY = 80
const ID = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/
const ASSET_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' }
const DATA_TYPES = new Set(['.json', '.csv', '.jsonl', '.tsv'])

export const notesRoot = (): string => process.env.HARNESS_NOTES_DIR || join(homedir(), '.neurath', 'notes')

const README = `# Neurath notes

Owner's private knowledge base, shown on Neurath's Notes screen. Never publish it or push it anywhere public.

- \`posts/<id>/index.md\`: one post per folder. A top-level folder is a project's or direction's main post; folders
  under it are deeper posts, embedded and expandable in their parent. Images sit beside the post.
- \`data/\`: snapshots (CSV, JSON, JSONL) that posts chart with \`\`\`chart blocks.
- Every edit is a commit: author = the agent (or Owner), message = why.
`

export function checkId(id: unknown): string {
  const s = String(id ?? '').trim().replace(/^\/+|\/+$/g, '')
  if (!ID.test(s)) throw new Error(`"${s}" isn't a post id: lowercase words joined by - or _, nested with / (venture/r2-pipeline)`)
  return s
}

const postFile = (root: string, id: string) => join(root, POSTS, ...id.split('/'), FILE)

function inside(root: string, rel: string): string {
  const p = normalize(join(root, rel))
  if (p !== root && !p.startsWith(root + sep)) throw new Error(`${rel} is outside the notes repo`)
  return p
}

function unquote(v: string): string {
  const t = v.trim()
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    const inner = t.slice(1, -1)
    return t.startsWith('"') ? inner.replace(/\\"/g, '"').replace(/\\n/g, '\n').replace(/\\\\/g, '\\') : inner.replace(/''/g, "'")
  }
  return t
}

export function parseFront(raw: string): { front: Record<string, string | string[]>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(raw)
  if (!m) return { front: {}, body: raw }
  const front: Record<string, string | string[]> = {}
  let listKey: string | null = null
  for (const line of m[1].split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(line)
    if (item && listKey) {
      const cur = front[listKey]
      front[listKey] = [...(Array.isArray(cur) ? cur : []), unquote(item[1])]
      continue
    }
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line)
    if (!kv) continue
    const [, k, v] = kv
    if (!v.trim()) {
      listKey = k
      front[k] = []
      continue
    }
    listKey = null
    const list = /^\[(.*)\]$/.exec(v.trim())
    front[k] = list ? list[1].split(',').map(unquote).filter(Boolean) : unquote(v)
  }
  return { front, body: raw.slice(m[0].length) }
}

const str = (v: string | string[] | undefined): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

function verdictOf(v: string | null): KbMeta['verdict'] {
  const s = v?.toLowerCase()
  if (!s) return null
  if (s.startsWith('confirm') || s === 'supported') return 'confirmed'
  if (s.startsWith('refute') || s === 'denied' || s === 'rejected') return 'refuted'
  return 'open'
}

function metaOf(front: Record<string, string | string[]>, body: string, id: string): KbMeta {
  const heading = /^#\s+(.+)$/m.exec(body)?.[1]?.trim()
  const firstPara = body.split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !/^(#|!\[|```|<|\||>|-{3,})/.test(p))
  const order = Number(str(front.order))
  const tags = Array.isArray(front.tags) ? front.tags : typeof front.tags === 'string' ? front.tags.split(',').map((t) => t.trim()).filter(Boolean) : []
  return {
    title: str(front.title) ?? heading ?? id.split('/').pop()!.replace(/[-_]/g, ' '),
    summary: (str(front.summary) ?? str(front.description) ?? firstPara?.replace(/\s+/g, ' ').slice(0, 280) ?? '').trim(),
    date: str(front.date),
    tags,
    author: str(front.author),
    source: str(front.source_url) ?? str(front.source),
    order: Number.isFinite(order) && str(front.order) ? order : null,
    kind: str(front.kind)?.toLowerCase() ?? null,
    verdict: verdictOf(str(front.verdict))
  }
}

const words = (s: string) => (s.match(/\S+/g) ?? []).length

async function git(root: string, args: string[], input?: string): Promise<string> {
  const p = run('git', ['-C', root, '-c', 'user.name=Neurath', '-c', 'user.email=notes@neurath.local', '-c', 'core.quotepath=off', ...args], { maxBuffer: 64 * 1024 * 1024, timeout: 30_000 })
  if (input !== undefined) p.child.stdin?.end(input)
  return (await p).stdout
}

const authorArg = (who: string) => `${who.replace(/[<>\n]/g, '').trim() || 'Unknown'} <${(who.replace(/[^\w.-]+/g, '-').toLowerCase() || 'unknown')}@neurath.local>`

const CHAT = /^[A-Za-z0-9][\w-]{5,79}$/
const cleanChat = (chat: unknown): string | null => (typeof chat === 'string' && CHAT.test(chat.trim()) ? chat.trim() : null)
const TRAILER_FMT = `%(trailers:key=${KB_CHAT_TRAILER},valueonly,separator=%x2c)`
const TRAILER_LINE = new RegExp(`\\n*^${KB_CHAT_TRAILER}:.*$`, 'gm')

export interface KbChatResolver {
  chat: (id: string, by: string, at: string) => string | null
  role: (chat: string) => string | null
}

function cleanReason(reason: unknown): string {
  const r = String(reason ?? '').trim()
  if (!r) throw new Error('Say why: every edit is a commit, and its reason is its message (e.g. "Seer run 14 landed: AUC 0.71")')
  return r.slice(0, 2000)
}

export class Notes {
  private cache: { at: number; posts: Map<string, KbPost> } | null = null
  private files = new Map<string, { mtimeMs: number; size: number; post: KbPost }>()
  private stamped: { head: string; stamps: Map<string, KbStamp> } | null = null
  private ready: Promise<void> | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private chatOf: KbChatResolver | null = null

  constructor(private root = notesRoot()) {}

  resolveChats(f: KbChatResolver): void {
    this.chatOf = f
  }

  private byline(id: string, st: KbStamp | undefined): Pick<KbPostInfo, 'updated' | 'updatedBy' | 'updatedChat' | 'updatedRole' | 'createdAt' | 'createdBy' | 'createdChat' | 'createdRole' | 'edits'> {
    if (!st) return { updated: null, updatedBy: null, updatedChat: null, updatedRole: null, createdAt: null, createdBy: null, createdChat: null, createdRole: null, edits: 0 }
    const safe = <T,>(f: () => T | null | undefined): T | null => {
      try {
        return f() ?? null
      } catch {
        return null
      }
    }
    const find = (by: string, at: string, chat: string | null) => chat ?? safe(() => this.chatOf?.chat(id, by, at))
    const role = (chat: string | null) => (chat ? safe(() => this.chatOf?.role(chat)) : null)
    const updatedChat = find(st.by, st.at, st.chat)
    const createdChat = find(st.firstBy, st.firstAt, st.firstChat)
    return { updated: st.at, updatedBy: st.by, updatedChat, updatedRole: role(updatedChat), createdAt: st.firstAt, createdBy: st.firstBy, createdChat, createdRole: role(createdChat), edits: st.edits }
  }

  private serial<T>(f: () => Promise<T>): Promise<T> {
    const next = this.queue.then(f, f)
    this.queue = next.catch(() => undefined)
    return next
  }

  private init(): Promise<void> {
    this.ready ??= (async () => {
      mkdirSync(join(this.root, POSTS), { recursive: true })
      mkdirSync(join(this.root, 'data'), { recursive: true })
      if (!existsSync(join(this.root, '.git'))) {
        await git(this.root, ['init', '-q', '-b', 'main'])
        if (!existsSync(join(this.root, 'README.md'))) writeFileSync(join(this.root, 'README.md'), README)
        await git(this.root, ['add', '-A'])
        await git(this.root, ['commit', '-q', '--allow-empty', '--author', authorArg('Neurath'), '-m', 'Start the knowledge base'])
      }
    })().catch((e) => {
      this.ready = null
      throw e
    })
    return this.ready
  }

  private scan(): Map<string, KbPost> {
    if (this.cache && Date.now() - this.cache.at < 5_000) return this.cache.posts
    const posts = new Map<string, KbPost>()
    const base = join(this.root, POSTS)
    const walk = (dir: string) => {
      let entries: string[]
      try {
        entries = readdirSync(dir)
      } catch {
        return
      }
      if (entries.includes(FILE) && dir !== base) {
        const id = relative(base, dir).split(sep).join('/')
        if (ID.test(id)) {
          try {
            const file = join(dir, FILE)
            const s = statSync(file)
            const was = this.files.get(file)
            if (was && was.mtimeMs === s.mtimeMs && was.size === s.size) {
              was.post.parent = null
              posts.set(id, was.post)
            } else {
              const raw = readFileSync(file, 'utf8')
              const { front, body } = parseFront(raw)
              const post: KbPost = { id, parent: null, ...metaOf(front, body, id), ...this.byline(id, undefined), words: words(body), body, raw }
              this.files.set(file, { mtimeMs: s.mtimeMs, size: s.size, post })
              posts.set(id, post)
            }
          } catch {
          }
        }
      }
      for (const e of entries) {
        if (e.startsWith('.') || e === FILE) continue
        const p = join(dir, e)
        try {
          if (statSync(p).isDirectory()) walk(p)
        } catch {
        }
      }
    }
    walk(base)
    for (const p of posts.values()) {
      const parts = p.id.split('/')
      for (let i = parts.length - 1; i > 0; i--) {
        const up = parts.slice(0, i).join('/')
        if (posts.has(up)) {
          p.parent = up
          break
        }
      }
    }
    this.cache = { at: Date.now(), posts }
    return posts
  }

  private head(): string | null {
    try {
      const head = readFileSync(join(this.root, '.git', 'HEAD'), 'utf8').trim()
      const ref = head.match(/^ref: (.+)$/)?.[1]
      return ref ? `${ref} ${readFileSync(join(this.root, '.git', ref), 'utf8').trim()}` : head
    } catch {
      return null
    }
  }

  private async stamps(): Promise<Map<string, KbStamp>> {
    const head = this.head()
    if (head && this.stamped?.head === head) return this.stamped.stamps
    const sha = head?.split(' ').pop() ?? ''
    const prev = this.stamped
    const oldSha = prev?.head.split(' ').pop() ?? ''
    const since = sha && oldSha && oldSha !== sha && (await git(this.root, ['merge-base', '--is-ancestor', oldSha, sha]).then(() => true, () => false))
    const range = since ? [`${oldSha}..${sha}`] : []
    const out = new Map<string, KbStamp>()
    const log = await git(this.root, ['log', `--format=%x1e%aI%x1f%an%x1f${TRAILER_FMT}`, '--name-only', ...range, '--', POSTS]).catch(() => null)
    for (const rec of (log ?? '').split('\x1e')) {
      const [h, ...files] = rec.trim().split('\n')
      if (!h) continue
      const [at, by, trailer = ''] = h.split('\x1f')
      const chat = cleanChat(trailer.split(',').pop())
      const seen = new Set<string>()
      for (const f of files) {
        const id = idOfPath(f)
        if (!id || seen.has(id)) continue
        seen.add(id)
        const st = out.get(id)
        if (!st) out.set(id, { at, by, chat, firstAt: at, firstBy: by, firstChat: chat, edits: 1 })
        else Object.assign(st, { firstAt: at, firstBy: by, firstChat: chat, edits: st.edits + 1 })
      }
    }
    if (since && prev)
      for (const [id, old] of prev.stamps) {
        const now = out.get(id)
        out.set(id, now ? { ...now, firstAt: old.firstAt, firstBy: old.firstBy, firstChat: old.firstChat, edits: old.edits + now.edits } : old)
      }
    if (head && log !== null && (log || since)) this.stamped = { head, stamps: out }
    return out
  }

  async index(): Promise<KbIndex> {
    try {
      await this.init()
      const posts = this.scan()
      const st = await this.stamps()
      const list: KbPostInfo[] = [...posts.values()].map(({ body: _b, raw: _r, ...info }) => ({ ...info, ...this.byline(info.id, st.get(info.id)) }))
      return { root: this.root, posts: list, error: null }
    } catch (e) {
      return { root: this.root, posts: [], error: (e as Error).message }
    }
  }

  async read(id: unknown): Promise<KbPost> {
    await this.init()
    const key = checkId(id)
    const post = this.scan().get(key)
    if (!post) throw new Error(`No post ${key}; kb.list has every id`)
    return { ...post, ...this.byline(key, (await this.stamps()).get(key)) }
  }

  async readMany(ids: unknown): Promise<Record<string, KbPost>> {
    await this.init()
    const posts = this.scan()
    const st = await this.stamps()
    const out: Record<string, KbPost> = {}
    for (const raw of Array.isArray(ids) ? ids.slice(0, READ_MANY) : []) {
      const post = posts.get(String(raw ?? ''))
      if (post) out[post.id] = { ...post, ...this.byline(post.id, st.get(post.id)) }
    }
    return out
  }

  async search(query: unknown, limit = 30): Promise<KbHit[]> {
    await this.init()
    const q = String(query ?? '').trim()
    if (!q) return []
    let test: (s: string) => number
    const re = /^\/(.+)\/([a-z]*)$/.exec(q)
    if (re) {
      const r = new RegExp(re[1], re[2].includes('i') ? re[2] : `${re[2]}i`)
      test = (s) => (r.test(s) ? 1 : 0)
    } else {
      const ws = q.toLowerCase().split(/\s+/)
      test = (s) => {
        const l = s.toLowerCase()
        let n = 0
        for (const w of ws) {
          if (!l.includes(w)) return 0
          n += l.split(w).length - 1
        }
        return n
      }
    }
    const hits: KbHit[] = []
    for (const p of this.scan().values()) {
      const i = test(p.id)
      const t = test(p.title)
      const s = test(p.summary)
      const b = test(p.body)
      if (!i && !t && !s && !b) continue
      const field: KbHit['field'] = t ? 'title' : i ? 'id' : s ? 'summary' : 'body'
      const text = field === 'title' || field === 'id' ? p.summary || p.title : field === 'summary' ? p.summary : p.body
      hits.push({ id: p.id, title: p.title, field, snippet: snippet(text, q), score: i * 120 + t * 100 + s * 10 + Math.min(b, 50) })
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, Math.max(1, Math.min(200, Number(limit) || 30)))
  }

  write(id: unknown, content: unknown, author: unknown, reason: unknown, chat?: unknown): Promise<KbWriteResult> {
    const key = checkId(id)
    const text = String(content ?? '')
    if (!text.trim()) throw new Error('A post can’t be empty; kb.remove deletes one')
    if (text.length > MAX_POST) throw new Error(`A post is at most ${MAX_POST} characters; split it into deeper posts`)
    const from = cleanChat(chat)
    const why = `${cleanReason(reason).replace(TRAILER_LINE, '')}${from ? `\n\n${KB_CHAT_TRAILER}: ${from}` : ''}`
    const who = String(author ?? '').trim() || 'Unknown'
    return this.serial(async () => {
      await this.init()
      const file = postFile(this.root, key)
      const before = existsSync(file) ? readFileSync(file, 'utf8') : null
      if (before === text) return { id: key, sha: null, changed: false }
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, text.endsWith('\n') ? text : `${text}\n`)
      return this.commit([relative(this.root, file)], who, why, key)
    })
  }

  remove(id: unknown, author: unknown, reason: unknown): Promise<KbWriteResult> {
    const key = checkId(id)
    const why = cleanReason(reason)
    return this.serial(async () => {
      await this.init()
      const dir = dirname(postFile(this.root, key))
      if (!existsSync(dir)) throw new Error(`No post ${key}`)
      rmSync(dir, { recursive: true, force: true })
      return this.commit([relative(this.root, dir)], String(author ?? '') || 'Unknown', why, key)
    })
  }

  writeData(path: unknown, content: unknown, author: unknown, reason: unknown): Promise<KbWriteResult> {
    const rel = String(path ?? '').replace(/^\/+/, '').replace(/^data\//, '')
    if (!rel || !DATA_TYPES.has(extname(rel).toLowerCase())) throw new Error('A data file is data/<name>.csv, .json, .jsonl or .tsv')
    const why = cleanReason(reason)
    const file = inside(join(this.root, 'data'), rel)
    return this.serial(async () => {
      await this.init()
      const text = String(content ?? '')
      if (existsSync(file) && readFileSync(file, 'utf8') === text) return { id: `data/${rel}`, sha: null, changed: false }
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, text)
      return this.commit([relative(this.root, file)], String(author ?? '') || 'Unknown', why, `data/${rel}`)
    })
  }

  async data(path: unknown): Promise<{ path: string; text: string; type: string }> {
    await this.init()
    const rel = String(path ?? '').replace(/^\/+/, '').replace(/^data\//, '')
    const file = inside(join(this.root, 'data'), rel)
    if (!DATA_TYPES.has(extname(file).toLowerCase())) throw new Error(`${rel} isn’t a data file (CSV, JSON, JSONL, TSV)`)
    if (!existsSync(file)) throw new Error(`No data file data/${rel}`)
    return { path: `data/${rel}`, text: readFileSync(file, 'utf8').slice(0, 5_000_000), type: extname(file).slice(1).toLowerCase() }
  }

  async readFile(rel: string): Promise<string | null> {
    await this.init()
    const file = inside(this.root, rel)
    return existsSync(file) ? readFileSync(file, 'utf8') : null
  }

  async statFile(rel: string): Promise<{ mtimeMs: number; size: number } | null> {
    await this.init()
    try {
      const s = statSync(inside(this.root, rel))
      return { mtimeMs: s.mtimeMs, size: s.size }
    } catch {
      return null
    }
  }

  async listFiles(dir: string): Promise<string[]> {
    await this.init()
    const base = inside(this.root, dir)
    const out: string[] = []
    const walk = (d: string) => {
      let entries: string[]
      try {
        entries = readdirSync(d)
      } catch {
        return
      }
      for (const e of entries) {
        if (e.startsWith('.')) continue
        const p = join(d, e)
        try {
          if (statSync(p).isDirectory()) walk(p)
          else out.push(relative(base, p).split(sep).join('/'))
        } catch {
        }
      }
    }
    walk(base)
    return out
  }

  updateFile<T>(rel: string, author: string, reason: string, f: (old: string | null) => { text: string; out: T }): Promise<T> {
    const why = cleanReason(reason)
    return this.serial(async () => {
      await this.init()
      const file = inside(this.root, rel)
      const old = existsSync(file) ? readFileSync(file, 'utf8') : null
      const { text, out } = f(old)
      if (text !== old) {
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, text)
        const cache = this.cache
        await this.commit([relative(this.root, file)], author || 'Unknown', why, rel)
        this.cache = cache
      }
      return out
    })
  }

  async asset(id: unknown, path: unknown): Promise<string | null> {
    const key = checkId(id)
    const rel = String(path ?? '').replace(/^\.\//, '')
    const type = ASSET_TYPES[extname(rel).toLowerCase()]
    if (!type || /^[a-z]+:/i.test(rel)) return null
    const file = inside(join(this.root, POSTS), join(...key.split('/'), rel))
    try {
      return `data:${type};base64,${readFileSync(file).toString('base64')}`
    } catch {
      return null
    }
  }

  private async commit(paths: string[], who: string, why: string, key: string): Promise<KbWriteResult> {
    await git(this.root, ['add', '-A', '--', ...paths])
    const staged = await git(this.root, ['diff', '--cached', '--name-only'])
    this.cache = null
    if (!staged.trim()) return { id: key, sha: null, changed: false }
    await git(this.root, ['commit', '-q', '--author', authorArg(who), '-F', '-'], why)
    return { id: key, sha: (await git(this.root, ['rev-parse', 'HEAD'])).trim(), changed: true }
  }

  async bundle(): Promise<{ root: string; base64: string }> {
    await this.init()
    const p = run('git', ['-C', this.root, 'bundle', 'create', '-', '--all'], { encoding: 'buffer', maxBuffer: 512 * 1024 * 1024, timeout: 120_000 })
    return { root: this.root, base64: (await p).stdout.toString('base64') }
  }

  async history(id?: unknown, limit = 100): Promise<KbCommit[]> {
    await this.init()
    const scope = id ? [join(POSTS, ...checkId(id).split('/'))] : []
    const log = await git(this.root, ['log', `-n${Math.max(1, Math.min(1000, Number(limit) || 100))}`, `--format=%x1e%H%x1f%aI%x1f%an%x1f${TRAILER_FMT}%x1f%B%x1f`, '--name-only', '--', ...scope])
    const commits = log
      .split('\x1e')
      .filter((r) => r.trim())
      .map((r) => {
        const [sha, at, author, trailer, reason, files = ''] = r.split('\x1f')
        const posts = [...new Set(files.split('\n').map(idOfPath).filter((x): x is string => !!x))]
        return { sha, at, author, reason: reason.replace(TRAILER_LINE, '').trim(), chat: cleanChat(trailer.split(',').pop()), posts }
      })
    for (const c of commits) {
      if (c.chat || !this.chatOf) continue
      for (const p of c.posts) {
        try {
          c.chat = this.chatOf.chat(p, c.author, c.at)
        } catch {
          c.chat = null
        }
        if (c.chat) break
      }
    }
    return commits
  }

  async diff(sha: unknown, id?: unknown): Promise<string> {
    await this.init()
    const s = String(sha ?? '')
    if (!/^[0-9a-f]{4,40}$/.test(s)) throw new Error('Pass a commit sha from kb.history')
    const scope = id ? ['--', join(POSTS, ...checkId(id).split('/'))] : []
    return git(this.root, ['show', '--format=', '--no-color', '--find-renames', s, ...scope])
  }

  async at(id: unknown, sha: unknown): Promise<string | null> {
    await this.init()
    const s = String(sha ?? '')
    if (!/^[0-9a-f]{4,40}$/.test(s)) throw new Error('Pass a commit sha from kb.history')
    return git(this.root, ['show', `${s}:${POSTS}/${checkId(id)}/${FILE}`]).catch(() => null)
  }

  async revert(id: unknown, sha: unknown, author: unknown, reason?: unknown): Promise<KbWriteResult> {
    const key = checkId(id)
    const s = String(sha ?? '')
    const old = await this.at(key, s)
    const why = `Revert ${key} to ${s.slice(0, 8)}${reason && String(reason).trim() ? `: ${String(reason).trim()}` : ''}`
    if (old === null) return this.remove(key, author, why)
    return this.write(key, old, author, why)
  }

  importFrontier(source?: unknown, author?: unknown): Promise<{ imported: string[]; skipped: string[]; sha: string | null }> {
    const src = String(source ?? '').trim() || join(homedir(), 'notes')
    return this.serial(async () => {
      await this.init()
      if (!existsSync(src)) throw new Error(`No Frontier Notes at ${src}`)
      const imported: string[] = []
      const skipped: string[] = []
      const groups: [string, string, string, string][] = [
        ['blogposts', 'external/notes', 'Frontier Notes', 'Owner’s own posts from Frontier Notes (the Hugo blog).'],
        ['external-posts', 'external/reading', 'Reading', 'Posts by others worth keeping (Substack imports), with their images.']
      ]
      const ensure = (id: string, text: string) => {
        const f = postFile(this.root, id)
        if (existsSync(f)) return
        mkdirSync(dirname(f), { recursive: true })
        writeFileSync(f, text)
      }
      ensure('external', `---\ntitle: "External"\norder: 90\nsummary: "Knowledge from outside Owner’s projects: his Frontier Notes posts and reading worth keeping."\n---\n\nKnowledge from outside the projects. Add to it over time: a Substack post converts with \`tools/substack2hugo.py\`, a LaTeX note with \`tools/latex2blog.py\`; put the result under \`posts/external/reading/<slug>/\`.\n\n\`\`\`posts\nexternal/notes\nexternal/reading\n\`\`\`\n`)
      for (const [from, to, title, summary] of groups) {
        const dir = join(src, from)
        if (!existsSync(dir)) continue
        ensure(to, `---\ntitle: "${title}"\nsummary: "${summary}"\n---\n\n${summary}\n\n\`\`\`posts\n${to}/*\n\`\`\`\n`)
        for (const slug of readdirSync(dir).sort()) {
          const from1 = join(dir, slug)
          if (slug === 'test-features' || !existsSync(join(from1, FILE)) || !ID.test(slug.toLowerCase())) continue
          const id = `${to}/${slug.toLowerCase()}`
          const dest = dirname(postFile(this.root, id))
          if (existsSync(dest)) {
            skipped.push(id)
            continue
          }
          cpSync(from1, dest, { recursive: true, filter: (p) => !p.split(sep).some((s) => s.startsWith('.')) })
          imported.push(id)
        }
      }
      for (const tool of ['latex2blog.py', 'substack2hugo.py']) {
        const t = join(src, tool)
        if (existsSync(t) && !existsSync(join(this.root, 'tools', tool))) {
          mkdirSync(join(this.root, 'tools'), { recursive: true })
          cpSync(t, join(this.root, 'tools', tool))
        }
      }
      const r = await this.commit([POSTS, 'tools'].filter((p) => existsSync(join(this.root, p))), String(author ?? '') || 'Owner', `Import Frontier Notes from ${src}: ${imported.length} posts`, 'external')
      return { imported, skipped, sha: r.sha }
    })
  }
}

function idOfPath(f: string): string | null {
  const m = /^posts\/(.+)\/index\.md$/.exec(f.trim())
  if (m) return m[1]
  const d = /^posts\/(.+)\/[^/]+$/.exec(f.trim())
  return d ? d[1].replace(/\/images$/, '') : null
}

function snippet(text: string, q: string): string {
  const flat = text.replace(/\s+/g, ' ')
  const first = q.replace(/^\/|\/[a-z]*$/g, '').toLowerCase().split(/\s+/)[0]
  const at = Math.max(0, flat.toLowerCase().indexOf(first))
  const start = Math.max(0, at - 80)
  return `${start ? '…' : ''}${flat.slice(start, start + 220)}${start + 220 < flat.length ? '…' : ''}`
}
