import { usePolled, type Polled } from '@/data/polled'
import { usePersistentState } from '@/data/persist'
import type { KbPostInfo } from '../../../shared/kb'
import { CONTEXT_CHARS, type KbAnchor, type KbComment, type KbCommentEntry, type KbCommentKind } from '../../../shared/kb-comments'

export const NOTES_COMMENTS_SHOWN_KEY = 'notes.commentsShown'
export const NOTES_SHOW_RESOLVED_KEY = 'notes.showResolved'
export const NOTES_COMMENT_DRAFT_KEY = 'notes.commentDraft'

const call = <T,>(method: string, ...args: unknown[]) => window.neurath.call<T>(method, ...args)
const waiting = (list: KbComment[] | null) => !!list?.some((c) => !c.resolved && c.to.some((r) => r.sentAt) && (c.replies.at(-1) ?? c).by === 'Owner')

export const useKbComments = (post: string): Polled<KbComment[]> => usePolled(`kb.comments:${post}`, () => call<KbComment[]>('kb.comments', post), (v) => (waiting(v) ? 5_000 : 15_000), false)

export function usePostComments(post: string) {
  const comments = useKbComments(post)
  const [commentsShown, setCommentsShown] = usePersistentState<boolean>(NOTES_COMMENTS_SHOWN_KEY, true)
  return { comments, commentsShown, setCommentsShown }
}

export const addComment = (post: string, anchor: KbAnchor, text: string, kind: KbCommentKind, to: string[]) => call<KbComment>('kb.comment', post, anchor, text, kind, 'Owner', null, to)
export const replyComment = (post: string, id: string, text: string, to: string[] = []) => call<KbComment>('kb.commentReply', post, id, text, 'Owner', null, to)
export const resolveComment = (post: string, id: string, resolved: boolean) => call<KbComment>('kb.commentResolve', post, id, resolved, 'Owner')
export const editComment = (post: string, id: string, reply: string | null, text: string) => call<KbComment>('kb.commentEdit', post, id, reply, text, 'Owner')
export const deleteComment = (post: string, id: string, reply?: string) => call<KbComment>('kb.commentDelete', post, id, 'Owner', reply)
export const restoreComment = (post: string, id: string, reply?: KbCommentEntry) => call<KbComment>('kb.commentRestore', post, id, 'Owner', reply)

export interface TextMap {
  text: string
  nodes: Text[]
  ni: number[]
  off: number[]
  index: Map<Text, number>
}

const SKIP = '.np-embed, .np-deeper, .katex-mathml, button, svg, script, style, [aria-hidden="true"], .nb-chart, .nb-plot, iframe'
const BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote, figcaption, dt, dd, .katex-display'

export function textMap(root: HTMLElement): TextMap {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      const skip = n.parentElement?.closest(SKIP)
      return skip && root.contains(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    }
  })
  const chars: string[] = []
  const ni: number[] = []
  const off: number[] = []
  const nodes: Text[] = []
  let lastBlock: Element | null = null
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const k = nodes.length
    nodes.push(n)
    const block = n.parentElement?.closest(BLOCK) ?? null
    if (chars.length && block !== lastBlock && chars[chars.length - 1] !== ' ') {
      chars.push(' ')
      ni.push(k)
      off.push(0)
    }
    lastBlock = block
    const d = n.data
    for (let i = 0; i < d.length; i++) {
      const c = d[i]
      if (/\s/.test(c)) {
        if (!chars.length || chars[chars.length - 1] === ' ') continue
        chars.push(' ')
      } else chars.push(c)
      ni.push(k)
      off.push(i)
    }
  }
  return { text: chars.join(''), nodes, ni, off, index: new Map(nodes.map((n, i) => [n, i])) }
}

function posOf(m: TextMap, k: number, o: number): number {
  let lo = 0
  let hi = m.ni.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (m.ni[mid] < k || (m.ni[mid] === k && m.off[mid] < o)) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function spanOfRange(m: TextMap, r: Range): { start: number; end: number } | null {
  let s = -1
  let e = -1
  for (let k = 0; k < m.nodes.length; k++) {
    const node = m.nodes[k]
    if (!r.intersectsNode(node)) continue
    const a = node === r.startContainer ? r.startOffset : 0
    const b = node === r.endContainer ? r.endOffset : node.length
    if (b <= a && node === r.endContainer && node !== r.startContainer) continue
    if (s < 0) s = posOf(m, k, a)
    e = posOf(m, k, b)
  }
  if (s < 0) return null
  while (s < e && m.text[s] === ' ') s++
  while (e > s && m.text[e - 1] === ' ') e--
  return e > s ? { start: s, end: e } : null
}

export const anchorOfSpan = (m: TextMap, s: number, e: number): KbAnchor => ({
  quote: m.text.slice(s, e),
  prefix: m.text.slice(Math.max(0, s - CONTEXT_CHARS), s),
  suffix: m.text.slice(e, e + CONTEXT_CHARS)
})

export function rangeOfSpan(m: TextMap, s: number, e: number): Range | null {
  if (e <= s || e > m.ni.length) return null
  const r = document.createRange()
  const last = e - 1
  try {
    r.setStart(m.nodes[m.ni[s]], m.off[s])
    r.setEnd(m.nodes[m.ni[last]], Math.min(m.nodes[m.ni[last]].length, m.off[last] + 1))
  } catch {
    return null
  }
  return r
}

export function posAtPoint(m: TextMap, x: number, y: number): number | null {
  const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null }
  const p = doc.caretPositionFromPoint?.(x, y)
  const node = p?.offsetNode ?? document.caretRangeFromPoint?.(x, y)?.startContainer
  const offset = p ? p.offset : (document.caretRangeFromPoint?.(x, y)?.startOffset ?? 0)
  if (!node || node.nodeType !== Node.TEXT_NODE) return null
  const k = m.index.get(node as Text)
  return k === undefined ? null : posOf(m, k, offset)
}

type HighlightCtor = new (...ranges: Range[]) => unknown
type HighlightRegistry = { set: (name: string, h: unknown) => void; delete: (name: string) => void }

export function paint(name: string, ranges: Range[]): void {
  const reg = (CSS as unknown as { highlights?: HighlightRegistry }).highlights
  const Ctor = (window as unknown as { Highlight?: HighlightCtor }).Highlight
  if (!reg || !Ctor) return
  if (!ranges.length) reg.delete(name)
  else reg.set(name, new Ctor(...ranges))
}

export interface CommentDraft {
  post: string
  anchor: KbAnchor
  text: string
  to: string[]
}
export interface CommentUndo {
  label: string
  run: () => Promise<unknown>
}
export interface Recipient {
  ref: string
  name: string
  role: string
}

export function recipientsFor(info: KbPostInfo | null): Recipient[] {
  const out: Recipient[] = []
  const add = (ref: string | null, name: string | null, role: string) => {
    if (!ref || !name || name === 'Owner' || out.some((r) => r.name === name)) return
    out.push({ ref, name, role })
  }
  add(info?.author ?? null, info?.author ?? null, 'author')
  add(info?.createdChat ?? info?.createdBy ?? null, info?.createdBy ?? null, 'author')
  add(info?.updatedChat ?? null, info?.updatedBy ?? null, 'last editor')
  add('Scholar', 'Scholar', 'CRO')
  return out
}

