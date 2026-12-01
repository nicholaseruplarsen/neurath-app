import { prefetch, usePolled, warm, type Polled } from '@/data/polled'
import type { KbCommit, KbHit, KbIndex, KbPost, KbPostInfo } from '../../../shared/kb'
import { tierOf } from '../../../shared/control'

export const NOTES_OPEN_KEY = 'notes.open'
export const NOTES_TREE_WIDTH_KEY = 'notes.treeWidth'
export const NOTES_TOC_WIDTH_KEY = 'notes.tocWidth'
export const NOTES_FOLDED_KEY = 'notes.folded'
export const NOTES_EXPANDED_KEY = 'notes.expanded'
export const NOTES_VIEW_KEY = 'notes.view'
export const NOTES_QUERY_KEY = 'notes.query'
export type NotesView = 'read' | 'tracker' | 'history' | 'edit'

const call = <T,>(method: string, ...args: unknown[]) => window.neurath.call<T>(method, ...args)

export const useKbIndex = (): Polled<KbIndex> => usePolled('kb.list', () => call<KbIndex>('kb.list'), 15_000)

const loadPost = (id: string | null) => () => (id ? call<KbPost>('kb.readView', id) : Promise.reject(new Error('No post chosen')))
const loadHistory = (id: string | null) => () => call<KbCommit[]>('kb.history', id ?? '', 200)

export const useKbPost = (id: string | null): Polled<KbPost> => usePolled(`kb.read:${id ?? ''}`, loadPost(id), 15_000)

export const useKbHistory = (id: string | null): Polled<KbCommit[]> => usePolled(`kb.history:${id ?? '*'}`, loadHistory(id), 30_000)

const warmedAt = new Map<string, number>()
export function warmKbRow(id: string): void {
  if (Date.now() - (warmedAt.get(id) ?? 0) < 10_000) return
  warmedAt.set(id, Date.now())
  void warm(`kb.read:${id}`, loadPost(id))
  void warm(`kb.history:${id}`, loadHistory(id))
}

const folderAt = new Map<string, number>()
export function prefetchKbFolder(posts: KbPostInfo[], id: string | null): void {
  if (!id || !posts.length) return
  const parent = posts.find((p) => p.id === id)?.parent ?? null
  const near = posts.filter((p) => p.parent === id || (parent ? p.parent === parent : !p.parent)).map((p) => p.id)
  const ids = [...new Set([id, ...(parent ? [parent] : []), ...near])].slice(0, 80)
  const key = ids.join('\n')
  if (Date.now() - (folderAt.get(key) ?? 0) < 60_000) return
  folderAt.set(key, Date.now())
  const batch = call<Record<string, KbPost>>('kb.readMany', ids)
  batch.catch(() => folderAt.delete(key))
  for (const pid of ids) prefetch(`kb.read:${pid}`, () => batch.then((m) => m[pid] ?? Promise.reject(new Error(`No post ${pid}`))))
}

export const kbSearch =(q: string) => call<KbHit[]>('kb.search', q, 40)
export const kbDiff = (sha: string, id: string | null) => call<string>('kb.diff', sha, id ?? '')
export const kbRevert = (id: string, sha: string) => call<{ sha: string | null; changed: boolean }>('kb.revert', id, sha, 'Owner', 'from the Notes screen')
export const kbWrite = (id: string, content: string, reason: string) => call<{ sha: string | null; changed: boolean }>('kb.write', id, content, 'Owner', reason)
export const kbRemove = (id: string, reason: string) => call<{ sha: string | null }>('kb.remove', id, 'Owner', reason)
export const kbImport = () => call<{ imported: string[]; skipped: string[] }>('kb.import')
export const kbData = (path: string) => call<{ path: string; text: string; type: string }>('kb.data', path)

const assets = new Map<string, Promise<string | null>>()
export function kbAsset(id: string, path: string): Promise<string | null> {
  const k = `${id}\n${path}`
  let p = assets.get(k)
  if (!p) {
    p = call<string | null>('kb.asset', id, path).catch(() => null)
    assets.set(k, p)
  }
  return p
}

export interface TreeNode {
  post: KbPostInfo
  children: TreeNode[]
}

export const findingDate = (p: KbPostInfo) => p.date ?? p.createdAt?.slice(0, 10) ?? null

const isFinding = (p: KbPostInfo) => p.kind === 'finding'

const byOrder = (a: KbPostInfo, b: KbPostInfo) => Number(isFinding(a)) - Number(isFinding(b)) || (isFinding(a) && isFinding(b) ? (findingDate(b) ?? '').localeCompare(findingDate(a) ?? '') : 0) || (a.order ?? 1e9) - (b.order ?? 1e9) || a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })

export function buildTree(posts: KbPostInfo[]): TreeNode[] {
  const nodes = new Map(posts.map((p) => [p.id, { post: p, children: [] as TreeNode[] }]))
  const roots: TreeNode[] = []
  for (const n of nodes.values()) (n.post.parent && nodes.get(n.post.parent) ? nodes.get(n.post.parent)!.children : roots).push(n)
  const sort = (list: TreeNode[]) => {
    list.sort((a, b) => byOrder(a.post, b.post))
    list.forEach((n) => sort(n.children))
  }
  sort(roots)
  return roots
}

export const childrenOf = (posts: KbPostInfo[], id: string) => posts.filter((p) => p.parent === id).sort(byOrder)

export function expandPostList(text: string, posts: KbPostInfo[]): string[] {
  const out: string[] = []
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const star = /^(.+)\/\*$/.exec(line)
    if (star) out.push(...childrenOf(posts, star[1]).map((p) => p.id))
    else out.push(line)
  }
  return [...new Set(out)]
}

export function visibleRows(tree: TreeNode[], folded: Set<string>): { node: TreeNode; depth: number }[] {
  const out: { node: TreeNode; depth: number }[] = []
  const walk = (list: TreeNode[], depth: number) => {
    for (const n of list) {
      out.push({ node: n, depth })
      if (n.children.length && !folded.has(n.post.id)) walk(n.children, depth + 1)
    }
  }
  walk(tree, 0)
  return out
}

export interface TocItem {
  id: string
  text: string
  depth: number
}

export const headingAnchors = (postId: string, i: number) => `nh-${postId.replace(/\//g, '--')}-${i}`
export const postAnchor = (postId: string) => `np-${postId.replace(/\//g, '--')}`

export function tocOf(body: string, postId: string): TocItem[] {
  const out: TocItem[] = []
  let fence = false
  for (const line of body.split('\n')) {
    if (/^ {0,3}(```|~~~)/.test(line)) fence = !fence
    if (fence) continue
    const m = /^ {0,3}(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line)
    if (!m) continue
    const text = m[2].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').replace(/\$([^$]+)\$/g, '$1')
    out.push({ id: headingAnchors(postId, out.length), text, depth: m[1].length })
  }
  return out
}

export interface PostPiece {
  text: string
  firstHeading: number
}

export function splitPost(body: string, firstSize = 600, size = 1500): PostPiece[] {
  const out: PostPiece[] = []
  let cur: string[] = []
  let len = 0
  let fence = false
  let math = false
  let headings = 0
  let first = 0
  for (const line of body.split('\n')) {
    if (!fence && !math && !line.trim() && len >= (out.length ? size : firstSize)) {
      out.push({ text: cur.join('\n'), firstHeading: first })
      cur = []
      len = 0
      first = headings
      continue
    }
    if (/^ {0,3}(```|~~~)/.test(line)) fence = !fence
    else if (!fence && line.trim() === '$$') math = !math
    if (!fence && !math && /^ {0,3}#{1,4}\s+\S/.test(line)) headings++
    cur.push(line)
    len += line.length + 1
  }
  if (cur.length) out.push({ text: cur.join('\n'), firstHeading: first })
  return out
}

export interface BlockProps {
  props: Record<string, unknown>
  body: string
}

export function parseBlock(text: string): BlockProps {
  const t = text.trim()
  if (t.startsWith('{')) {
    try {
      return { props: JSON.parse(t) as Record<string, unknown>, body: '' }
    } catch {
    }
  }
  const lines = text.split('\n')
  const props: Record<string, unknown> = {}
  let i = 0
  for (; i < lines.length; i++) {
    const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(lines[i])
    if (!m) break
    const v = m[2].trim()
    try {
      props[m[1]] = JSON.parse(v)
    } catch {
      props[m[1]] = v
    }
  }
  return { props, body: lines.slice(i).join('\n').replace(/^\s*\n/, '') }
}

export type Row = Record<string, unknown>

export function parseRows(text: string, type: string): Row[] {
  if (type === 'json') {
    const v = JSON.parse(text) as unknown
    return Array.isArray(v) ? (v as Row[]) : v && typeof v === 'object' ? Object.values(v as Record<string, Row>) : []
  }
  if (type === 'jsonl') return text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as Row)
  const sep = type === 'tsv' ? '\t' : ','
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  if (!lines.length) return []
  const split = (l: string) => {
    const out: string[] = []
    let cur = ''
    let q = false
    for (let i = 0; i < l.length; i++) {
      const c = l[i]
      if (q) {
        if (c === '"' && l[i + 1] === '"') {
          cur += '"'
          i++
        } else if (c === '"') q = false
        else cur += c
      } else if (c === '"') q = true
      else if (c === sep) {
        out.push(cur)
        cur = ''
      } else cur += c
    }
    out.push(cur)
    return out
  }
  const head = split(lines[0]).map((h) => h.trim())
  return lines.slice(1).map((l) => {
    const cells = split(l)
    const row: Row = {}
    head.forEach((h, i) => {
      const s = (cells[i] ?? '').trim()
      const n = Number(s)
      row[h] = s !== '' && Number.isFinite(n) ? n : s
    })
    return row
  })
}

export function pick(v: unknown, path: string): unknown {
  if (!path) return v
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), v)
}

export async function loadRows(props: Record<string, unknown>): Promise<Row[]> {
  let rows: unknown
  if (Array.isArray(props.rows)) rows = props.rows
  else if (typeof props.data === 'string') {
    const d = await kbData(props.data)
    rows = parseRows(d.text, d.type)
  } else if (typeof props.call === 'string') {
    if (tierOf(props.call, []) !== 'read') throw new Error(`${props.call} isn’t a read-only method, so a post can’t call it`)
    const args = Array.isArray(props.args) ? props.args : []
    rows = await window.neurath.call(props.call, ...args)
  } else throw new Error('A chart needs rows, data: data/<file> or call: <read method>')
  rows = pick(rows, typeof props.path === 'string' ? props.path : '')
  if (!Array.isArray(rows)) throw new Error('The chart’s data isn’t a list of rows (set path: to the list in it)')
  return rows as Row[]
}

type Tok = { t: 'n'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string }

const FNS: Record<string, (...a: number[]) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  exp: Math.exp, log: Math.log, ln: Math.log, log2: Math.log2, log10: Math.log10, sqrt: Math.sqrt, abs: Math.abs, sign: Math.sign, floor: Math.floor, ceil: Math.ceil, round: Math.round,
  min: Math.min, max: Math.max, pow: Math.pow, sigmoid: (x) => 1 / (1 + Math.exp(-x)), clamp: (x, a, b) => Math.min(b, Math.max(a, x))
}
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E }

function lex(src: string): Tok[] {
  const out: Tok[] = []
  const re = /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|([A-Za-z_]\w*)|(<=|>=|==|!=|&&|\|\||[-+*/^%(),?:<>!]))/y
  let i = 0
  while (i < src.length) {
    if (/^\s*$/.test(src.slice(i))) break
    re.lastIndex = i
    const m = re.exec(src)
    if (!m) throw new Error(`Can’t read “${src.slice(i, i + 12)}”`)
    i = re.lastIndex
    if (m[1]) out.push({ t: 'n', v: Number(m[1]) })
    else if (m[2]) out.push({ t: 'id', v: m[2] })
    else out.push({ t: 'op', v: m[3] })
  }
  return out
}

export type Expr = (vars: Record<string, number>) => number

export function compileExpr(src: string): Expr {
  const toks = lex(src)
  let p = 0
  const peek = () => toks[p]
  const isOp = (v: string) => peek()?.t === 'op' && peek()!.v === v
  const eat = (v: string) => {
    if (!isOp(v)) throw new Error(`Expected ${v}`)
    p++
  }
  const bin = (next: () => Expr, ops: string[], f: (op: string, a: number, b: number) => number): (() => Expr) => () => {
    let l = next()
    while (peek()?.t === 'op' && ops.includes(String(peek()!.v))) {
      const op = (toks[p++] as { v: string }).v
      const r = next()
      const a = l
      l = (s) => f(op, a(s), r(s))
    }
    return l
  }
  const primary = (): Expr => {
    const t = toks[p++]
    if (!t) throw new Error('The expression ends early')
    if (t.t === 'n') return () => t.v
    if (t.t === 'op' && t.v === '(') {
      const e = ternary()
      eat(')')
      return e
    }
    if (t.t === 'op' && (t.v === '-' || t.v === '+' || t.v === '!')) {
      const e = power()
      return t.v === '-' ? (s) => -e(s) : t.v === '!' ? (s) => (e(s) ? 0 : 1) : e
    }
    if (t.t === 'id') {
      if (isOp('(')) {
        const fn = FNS[t.v]
        if (!fn) throw new Error(`No function ${t.v}`)
        p++
        const args: Expr[] = []
        if (!isOp(')')) {
          args.push(ternary())
          while (isOp(',')) {
            p++
            args.push(ternary())
          }
        }
        eat(')')
        return (s) => fn(...args.map((a) => a(s)))
      }
      const name = t.v
      if (name in CONSTS) return () => CONSTS[name]
      return (s) => {
        if (!(name in s)) throw new Error(`No variable ${name}`)
        return s[name]
      }
    }
    throw new Error(`Unexpected ${t.v}`)
  }
  const power = (): Expr => {
    const b = primary()
    if (isOp('^')) {
      p++
      const e = power()
      return (s) => Math.pow(b(s), e(s))
    }
    return b
  }
  const mul = bin(power, ['*', '/', '%'], (op, a, b) => (op === '*' ? a * b : op === '/' ? a / b : a % b))
  const add = bin(mul, ['+', '-'], (op, a, b) => (op === '+' ? a + b : a - b))
  const cmp = bin(add, ['<', '>', '<=', '>=', '==', '!='], (op, a, b) => Number(op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : op === '>=' ? a >= b : op === '==' ? a === b : a !== b))
  const and = bin(cmp, ['&&'], (_o, a, b) => Number(!!a && !!b))
  const or = bin(and, ['||'], (_o, a, b) => Number(!!a || !!b))
  function ternary(): Expr {
    const c = or()
    if (!isOp('?')) return c
    p++
    const a = ternary()
    eat(':')
    const b = ternary()
    return (s) => (c(s) ? a(s) : b(s))
  }
  const e = ternary()
  if (p < toks.length) throw new Error(`Unexpected ${(toks[p] as { v: unknown }).v}`)
  return e
}

export function fmtNum(v: number): string {
  if (!Number.isFinite(v)) return String(v)
  const a = Math.abs(v)
  if (a !== 0 && (a >= 1e6 || a < 1e-3)) return v.toExponential(2)
  return Number(v.toPrecision(4)).toLocaleString(undefined, { maximumFractionDigits: 4 })
}

export function ago(iso: string | null): string {
  if (!iso) return 'never'
  const s = (Date.now() - Date.parse(iso)) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  if (s < 86400 * 30) return `${Math.round(s / 86400)} d ago`
  return new Date(iso).toLocaleDateString()
}

export function ticks(lo: number, hi: number, n = 5): number[] {
  if (!(hi > lo)) return [lo]
  const step0 = (hi - lo) / n
  const mag = Math.pow(10, Math.floor(Math.log10(step0)))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) ?? step0
  const out: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)))
  return out
}
