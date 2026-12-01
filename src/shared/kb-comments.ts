export interface KbAnchor {
  quote: string
  prefix: string
  suffix: string
}

export interface KbCommentEntry {
  id: string
  by: string
  chat: string | null
  at: string
  text: string
  edited: string | null
}

export interface KbRecipient {
  chat: string
  name: string
  sentAt: string | null
  error: string | null
}

export type KbCommentKind = 'highlight' | 'comment'

export interface KbComment extends KbCommentEntry {
  post: string
  kind: KbCommentKind
  anchor: KbAnchor
  replies: KbCommentEntry[]
  to: KbRecipient[]
  resolved: { at: string; by: string } | null
  deleted: { at: string; by: string } | null
}

export const CONTEXT_CHARS = 48
export const MAX_QUOTE = 4000
export const MAX_COMMENT = 20_000

export const squash = (s: string): string => s.replace(/\s+/g, ' ')

export const plainQuote = (s: string): string =>
  squash(
    s
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/(\*\*|__|\*|_|~~)(?=\S)([^*_~]*?\S)\1/g, '$2')
      .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/gm, '')
  ).trim()

export function anchorIn(text: string, quote: string): KbAnchor | null {
  const flat = plainQuote(text)
  const q = plainQuote(quote)
  if (!q) return null
  const at = flat.indexOf(q)
  if (at < 0) return null
  return { quote: q, prefix: flat.slice(Math.max(0, at - CONTEXT_CHARS), at), suffix: flat.slice(at + q.length, at + q.length + CONTEXT_CHARS) }
}

const commonTail = (a: string, b: string): number => {
  let n = 0
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++
  return n
}
const commonHead = (a: string, b: string): number => {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n++
  return n
}

export function findAnchor(text: string, anchor: KbAnchor): { start: number; end: number } | null {
  const tries = [squash(anchor.quote).trim(), plainQuote(anchor.quote)]
  for (const q of tries) {
    if (!q) continue
    let best: { start: number; score: number } | null = null
    for (let at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + 1)) {
      const score = commonTail(text.slice(Math.max(0, at - anchor.prefix.length), at), anchor.prefix) + commonHead(text.slice(at + q.length, at + q.length + anchor.suffix.length), anchor.suffix)
      if (!best || score > best.score) best = { start: at, score }
    }
    if (best) return { start: best.start, end: best.start + q.length }
  }
  return null
}
