import { execFile } from 'node:child_process'
import { watch, type FSWatcher } from 'node:fs'
import { open, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'
import type { CodeCommit, CodeEdit, CodeFile, CodeGraph, CodeLive } from '../shared/code-graph'
import type { SessionSummary } from '../shared/sessions'
import { createRequire } from 'node:module'

const GRAPH_MS = 15_000
const LIVE_MS = 8_000
const EDITING_MS = 15 * 60_000
const TAIL = 256 * 1024
const WHO_MS = 60_000
const CODE = /\.(ts|tsx|mts|js|mjs|cjs)$/
const SKIP = /(^|\/)(vendor|node_modules|claude-reference|tern-reference)\/|\.d\.ts$/
const ROOTS = ['src/', 'scripts/']

function git(dir: string, args: string[]): Promise<string> {
  return new Promise((done, fail) =>
    execFile('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: 8000, maxBuffer: 16 * 1024 * 1024 }, (err, out) => (err ? fail(err) : done(out)))
  )
}

export function groupOf(path: string): string {
  const p = path.split('/')
  if (p[0] === 'scripts') return 'scripts'
  if (p[1] === 'renderer') return p[3] && p.length > 4 ? `renderer/${p[3]}` : 'renderer'
  if (p[1] === 'backend') return p.length > 3 ? `backend/${p[2]}` : 'backend'
  if (p[1] === 'preload') return 'main'
  return p[1] ?? p[0]
}

export function importsOf(text: string): string[] {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const out = new Set<string>()
  const re = /(?:\bimport\s+(?:type\s+)?(?:[\w*{}\s,$]+\s+from\s+)?|\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s+from\s+|\bimport\s*\(\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g
  for (const m of code.matchAll(re)) out.add(m[1])
  return [...out]
}

const EXTS = ['', '.ts', '.tsx', '.mts', '.js', '.mjs', '.cjs', '/index.ts', '/index.tsx', '/index.js']

export function resolveImport(from: string, spec: string, has: (p: string) => boolean): string | null {
  let base: string
  if (spec.startsWith('@/')) base = `src/renderer/src/${spec.slice(2)}`
  else if (spec.startsWith('.')) base = posix.normalize(posix.join(posix.dirname(from), spec))
  else return null
  base = base.replace(/\?.*$/, '')
  for (const e of EXTS) if (has(base + e)) return base + e
  const bare = base.replace(/\.(js|mjs|cjs)$/, '')
  if (bare !== base) for (const e of EXTS) if (has(bare + e)) return bare + e
  return null
}

interface Parsed {
  key: string
  lines: number
  tokens: number | null
  imports: string[]
}

export const TOKENIZER = 'Anthropic’s published Claude tokenizer (@anthropic-ai/tokenizer, made for earlier Claude models, so ≈ for today’s)'

let encoder: { encode: (text: string, special: 'all') => Uint32Array } | null = null
let encoderError: string | null = null
export function countTokens(text: string): number | null {
  if (!encoder && !encoderError) {
    try {
      encoder = createRequire(__filename)('@anthropic-ai/tokenizer').getTokenizer()
    } catch (e) {
      encoderError = e instanceof Error ? e.message : String(e)
    }
  }
  return encoder ? encoder.encode(text.normalize('NFKC'), 'all').length : null
}

export function devCheckout(): string {
  return process.env.HARNESS_DEV_CHECKOUT ?? join(homedir(), '.neurath', 'tasks.noindex', 'dev')
}

export class CodeGraphs {
  private parsed = new Map<string, Parsed>()
  private churn: { head: string; counts: Map<string, number>; touched: Map<string, number> } | null = null
  private history = new Map<string, CodeCommit[]>()
  private graph: { at: number; value: Promise<CodeGraph> } | null = null
  private live: { at: number; value: Promise<CodeLive> } | null = null

  private who = new Map<string, { at: number; chat: string | null }>()

  constructor(
    private readonly repo: string,
    private readonly sessions: () => Promise<SessionSummary[]>
  ) {}

  private async root(): Promise<string> {
    const dev = devCheckout()
    return (await stat(join(dev, '.git')).then(() => true, () => false)) ? dev : this.repo
  }

  private built: CodeGraph | null = null
  private builtAt = 0
  private dirty = true
  private watching: FSWatcher | null = null

  view(): Promise<CodeGraph> {
    if (this.built) {
      if (this.dirty || Date.now() - this.builtAt >= GRAPH_MS) void this.rebuild().catch((e) => console.error('code graph:', e))
      return Promise.resolve(this.built)
    }
    return this.rebuild()
  }

  warm(): void {
    void this.rebuild().catch(() => undefined)
  }

  private rebuild(): Promise<CodeGraph> {
    if (this.graph) return this.graph.value
    this.dirty = false
    const value = this.build().then((g) => {
      this.built = g
      this.builtAt = Date.now()
      void this.watch(g.root)
      return g
    })
    this.graph = { at: Date.now(), value }
    value.then(
      () => (this.graph = null),
      () => ((this.graph = null), (this.dirty = true))
    )
    return value
  }

  private async watch(root: string): Promise<void> {
    if (this.watching) return
    try {
      this.watching = watch(join(root, '.git'), { persistent: false }, (_e, name) => {
        if (name && /^(HEAD|index|ORIG_HEAD|FETCH_HEAD|packed-refs|refs)/.test(String(name))) this.dirty = true
      })
      this.watching.on('error', () => ((this.watching = null), (this.dirty = true)))
    } catch {
      this.watching = null
    }
  }

  liveEdits(): Promise<CodeLive> {
    if (this.live && Date.now() - this.live.at < LIVE_MS) return this.live.value
    const value = this.readLive()
    this.live = { at: Date.now(), value }
    value.catch(() => (this.live = null))
    return value
  }

  private async build(): Promise<CodeGraph> {
    const root = await this.root()
    const listed = await git(root, ['ls-files', '-co', '--exclude-standard', '--', ...ROOTS])
    const paths = [...new Set(listed.split('\n'))].filter((p) => p && CODE.test(p) && !SKIP.test(p)).sort()
    const head = (await git(root, ['rev-parse', '--short', 'HEAD'])).trim()
    const { counts, touched } = await this.churnAt(root, head)
    const parsed = new Map<string, Parsed>()
    await Promise.all(
      paths.map(async (p) => {
        const s = await stat(join(root, p)).catch(() => null)
        if (!s?.isFile()) return
        const key = `${s.mtimeMs}:${s.size}`
        const old = this.parsed.get(p)
        if (old?.key === key && (old.tokens !== null || encoderError)) return void parsed.set(p, old)
        const text = await readFile(join(root, p), 'utf8').catch(() => null)
        if (text === null) return
        parsed.set(p, { key, lines: text.split('\n').length, tokens: countTokens(text), imports: importsOf(text) })
      })
    )
    this.parsed = parsed
    const kept = paths.filter((p) => parsed.has(p))
    const index = new Map(kept.map((p, i) => [p, i]))
    const has = (p: string) => index.has(p)
    const files: CodeFile[] = kept.map((p) => {
      const f = parsed.get(p)!
      const imports = new Set<number>()
      for (const spec of f.imports) {
        const to = resolveImport(p, spec, has)
        if (to && to !== p) imports.add(index.get(to)!)
      }
      return { path: p, group: groupOf(p), lines: f.lines, tokens: f.tokens, churn: counts.get(p) ?? 0, touched: touched.get(p) ?? 0, imports: [...imports].sort((a, b) => a - b) }
    })
    return { root, head, files, maxChurn: Math.max(0, ...files.map((f) => f.churn)), tokenizer: encoder ? TOKENIZER : null, tokenizerError: encoderError }
  }

  private async churnAt(root: string, head: string): Promise<{ counts: Map<string, number>; touched: Map<string, number> }> {
    if (this.churn?.head === head) return this.churn
    const log = await git(root, ['log', '--since=90.days', '--no-merges', '--name-only', '--format=%x1e%ct', '--', ...ROOTS]).catch(() => '')
    const week = Date.now() - 7 * 86_400_000
    const counts = new Map<string, number>()
    const touched = new Map<string, number>()
    for (const commit of log.split('\x1e')) {
      const [time, ...names] = commit.split('\n').map((l) => l.trim())
      const at = Number(time) * 1000
      if (!at) continue
      for (const p of new Set(names.filter(Boolean))) {
        if (!touched.has(p)) touched.set(p, at)
        if (at >= week) counts.set(p, (counts.get(p) ?? 0) + 1)
      }
    }
    this.churn = { head, counts, touched }
    return this.churn
  }

  async fileHistory(path: string): Promise<CodeCommit[]> {
    if (typeof path !== 'string' || !path || path.startsWith('/') || path.split('/').includes('..')) throw new Error('A repo-relative file path is required')
    const root = await this.root()
    const head = (await git(root, ['rev-parse', '--short', 'HEAD'])).trim()
    const key = `${head}:${path}`
    const kept = this.history.get(key)
    if (kept) return kept
    const log = await git(root, ['log', '-n', '8', '--no-merges', '--format=%h%x1f%ct%x1f%s', '--', path])
    const origin = (await git(root, ['remote', 'get-url', 'origin']).catch(() => '')).trim().match(/github\.com[:/]([^/]+\/[^/.\s]+)/)?.[1]
    const commits = log
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [sha, ct, subject] = l.split('\x1f')
        const pr = Number(subject.match(/\(#(\d+)\)\s*$/)?.[1]) || null
        return { sha, at: Number(ct) * 1000, subject, pr, url: pr && origin ? `https://github.com/${origin}/pull/${pr}` : null }
      })
    if (this.history.size > 200) this.history.clear()
    this.history.set(key, commits)
    return commits
  }

  private async readLive(): Promise<CodeLive> {
    const root = await this.root()
    const list = await git(root, ['worktree', 'list', '--porcelain'])
    const trees: { path: string; branch: string }[] = []
    for (const block of list.split('\n\n')) {
      const path = block.match(/^worktree (.+)$/m)?.[1]
      const branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1]
      if (!path || !branch || path === root || path === this.repo || branch === 'dev' || /^\d+\.\d+$/.test(branch) || /^prunable/m.test(block)) continue
      trees.push({ path, branch })
    }
    const now = Date.now()
    const edits: CodeEdit[] = []
    await Promise.all(
      trees.map(async (t) => {
        const status = await git(t.path, ['status', '--porcelain', '-uall', '--', ...ROOTS]).catch(() => '')
        for (const line of status.split('\n')) {
          if (line.length < 4 || line.startsWith('D') || line[1] === 'D') continue
          const path = line.slice(3).replace(/^.* -> /, '').replace(/^"|"$/g, '')
          if (!CODE.test(path) || SKIP.test(path)) continue
          const s = await stat(join(t.path, path)).catch(() => null)
          if (s && now - s.mtimeMs < EDITING_MS) edits.push({ path, worktree: t.path, branch: t.branch, chat: null, at: s.mtimeMs })
        }
      })
    )
    edits.sort((a, b) => b.at - a.at)
    const chats = new Map(await Promise.all([...new Set(edits.map((e) => e.worktree))].map(async (w) => [w, await this.chatIn(w)] as const)))
    for (const e of edits) e.chat = chats.get(e.worktree) ?? null
    return { edits, windowMs: EDITING_MS }
  }

  private async chatIn(worktree: string): Promise<string | null> {
    const known = this.who.get(worktree)
    if (known && Date.now() - known.at < WHO_MS) return known.chat
    const since = Date.now() - 3600_000
    const recent = (await this.sessions().catch(() => [] as SessionSummary[])).filter((s) => s.provider === 'claude-code' && Date.parse(s.updatedAt) > since).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    const tails = await Promise.all(recent.slice(0, 40).map(async (s) => [s.id, await tailOf(s.path)] as const))
    const chat = tails.find(([, t]) => t.includes(`"file_path":"${worktree}/`))?.[0] ?? tails.find(([, t]) => t.includes(`${worktree}/`))?.[0] ?? null
    this.who.set(worktree, { at: Date.now(), chat })
    return chat
  }
}

async function tailOf(file: string): Promise<string> {
  const fh = await open(file, 'r').catch(() => null)
  if (!fh) return ''
  try {
    const { size } = await fh.stat()
    const length = Math.min(size, TAIL)
    const buf = Buffer.alloc(length)
    await fh.read(buf, 0, length, size - length)
    return buf.toString('utf8')
  } finally {
    await fh.close()
  }
}
