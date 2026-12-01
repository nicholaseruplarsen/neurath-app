import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { CONTEXT_CHARS } from '../shared/kb-comments'
import { MAX_PDF_COMMENT, MAX_PDF_QUOTE, type PdfAnchor, type PdfComment, type PdfCommentKind, type PdfCommentPatch, type PdfCommentPlace } from '../shared/pdf-comments'

type Stored = PdfComment & { deleted: { at: string; by: string } | null }
type Store = Record<string, Stored[]>

const HERE = process.platform === 'darwin' ? 'mac' : 'devbox'
const fileOf = (dir: string) => join(dir, 'pdf-comments.json')

function where(path: unknown, machine: unknown): { file: string; machine: string; key: string } {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('pass the .tex or .pdf as an absolute path')
  if (!/\.(tex|pdf)$/i.test(path)) throw new Error('comments go on a .tex (its built PDF) or a .pdf')
  const m = machine === 'devbox' || machine === 'mac' ? machine : HERE
  const file = resolve(path)
  return { file, machine: m, key: `${m}:${file}` }
}

function read(dir: string): Store {
  try {
    const s = JSON.parse(readFileSync(fileOf(dir), 'utf8')) as Store
    return s && typeof s === 'object' ? s : {}
  } catch {
    return {}
  }
}

function write(dir: string, s: Store): void {
  const tmp = `${fileOf(dir)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(s))
  renameSync(tmp, fileOf(dir))
}

const strip = ({ deleted: _deleted, ...c }: Stored): PdfComment => c
const lineRange = (v: unknown): [number, number] | null =>
  Array.isArray(v) && v.length === 2 && v.every((n) => Number.isInteger(n) && n > 0) ? [Math.min(v[0], v[1]), Math.max(v[0], v[1])] : null

function anchorOf(v: unknown): PdfAnchor {
  const a = (v ?? {}) as Record<string, unknown>
  const quote = typeof a.quote === 'string' ? a.quote.replace(/\s+/g, ' ').trim() : ''
  if (!quote) throw new Error('the anchor needs the quoted text: { quote, prefix, suffix, page }')
  if (quote.length > MAX_PDF_QUOTE) throw new Error(`the quote is longer than ${MAX_PDF_QUOTE} characters; select less`)
  const page = Number(a.page)
  if (!Number.isInteger(page) || page < 1) throw new Error('the anchor needs the page number it is on (from 1)')
  const side = (s: unknown) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').slice(-CONTEXT_CHARS * 2) : '')
  return { quote, prefix: side(a.prefix), suffix: typeof a.suffix === 'string' ? a.suffix.replace(/\s+/g, ' ').slice(0, CONTEXT_CHARS * 2) : '', page }
}

export function pdfCommentsList(dir: string, path: unknown, machine?: unknown): PdfComment[] {
  const w = where(path, machine)
  return (read(dir)[w.key] ?? []).filter((c) => !c.deleted).map(strip)
}

export function pdfCommentsAdd(dir: string, path: unknown, machine: unknown, input: unknown): PdfComment {
  const w = where(path, machine)
  const i = (input ?? {}) as Record<string, unknown>
  const kind: PdfCommentKind = i.kind === 'highlight' ? 'highlight' : 'comment'
  const text = typeof i.text === 'string' ? i.text.trim() : ''
  if (kind === 'comment' && !text) throw new Error('a comment needs its text (or add it as kind "highlight")')
  if (text.length > MAX_PDF_COMMENT) throw new Error(`the comment is longer than ${MAX_PDF_COMMENT} characters`)
  const c: Stored = {
    id: randomUUID(),
    file: w.file,
    machine: w.machine,
    kind,
    text,
    by: typeof i.by === 'string' && i.by.trim() ? i.by.trim().slice(0, 60) : 'you',
    at: new Date().toISOString(),
    anchor: anchorOf(i.anchor),
    lines: lineRange(i.lines),
    orphaned: false,
    resolved: null,
    sent: [],
    deleted: null
  }
  const s = read(dir)
  s[w.key] = [...(s[w.key] ?? []), c]
  write(dir, s)
  return strip(c)
}

export function pdfCommentsUpdate(dir: string, path: unknown, machine: unknown, id: unknown, patch: unknown): PdfComment {
  const w = where(path, machine)
  const s = read(dir)
  const c = (s[w.key] ?? []).find((x) => x.id === id)
  if (!c) throw new Error(`no comment ${String(id)} on ${w.file}`)
  const p = (patch ?? {}) as PdfCommentPatch
  const now = new Date().toISOString()
  if (typeof p.text === 'string') {
    const t = p.text.trim()
    if (c.kind === 'comment' && !t) throw new Error('a comment can’t be empty; delete it instead')
    if (t.length > MAX_PDF_COMMENT) throw new Error(`the comment is longer than ${MAX_PDF_COMMENT} characters`)
    c.text = t
    if (t && c.kind === 'highlight') c.kind = 'comment'
  }
  if (p.reply && typeof p.reply.text === 'string') {
    const t = p.reply.text.trim()
    if (!t) throw new Error('a reply can’t be empty')
    if (t.length > MAX_PDF_COMMENT) throw new Error(`the reply is longer than ${MAX_PDF_COMMENT} characters`)
    c.replies = [...(c.replies ?? []), { text: t, by: String(p.reply.by || 'agent').slice(0, 60), at: now }]
  }
  if (typeof p.resolved === 'boolean') c.resolved = p.resolved ? { at: now, by: 'you' } : null
  if (typeof p.deleted === 'boolean') c.deleted = p.deleted ? { at: now, by: 'you' } : null
  if (p.sent && typeof p.sent.chat === 'string') c.sent = [...c.sent, { chat: p.sent.chat, name: String(p.sent.name ?? p.sent.chat).slice(0, 60), at: now }].slice(-20)
  write(dir, s)
  return strip(c)
}

export function pdfCommentsPlace(dir: string, path: unknown, machine: unknown, places: unknown): number {
  const w = where(path, machine)
  if (!Array.isArray(places)) throw new Error('pass a list of { id, page?, lines?, orphaned }')
  const s = read(dir)
  const list = s[w.key] ?? []
  let changed = 0
  for (const raw of places as PdfCommentPlace[]) {
    const c = list.find((x) => x.id === raw?.id)
    if (!c) continue
    const page = Number.isInteger(raw.page) && raw.page! > 0 ? raw.page! : c.anchor.page
    const lines = raw.lines === undefined ? c.lines : lineRange(raw.lines)
    const orphaned = !!raw.orphaned
    if (page === c.anchor.page && orphaned === c.orphaned && JSON.stringify(lines) === JSON.stringify(c.lines)) continue
    c.anchor.page = page
    c.lines = lines
    c.orphaned = orphaned
    changed++
  }
  if (changed) write(dir, s)
  return changed
}
