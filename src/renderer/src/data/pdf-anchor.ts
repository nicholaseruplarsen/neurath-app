import { CONTEXT_CHARS, findAnchor } from '../../../shared/kb-comments'
import type { PdfAnchor } from '../../../shared/pdf-comments'

export interface PageItem {
  str: string
  hasEOL?: boolean
  transform: number[]
  width: number
  height: number
}

export interface ItemText {
  text: string
  item: number[]
  ch: number[]
}

function squasher() {
  let text = ''
  let space = true
  return {
    push(c: string, at: () => void) {
      if (/\s/.test(c)) {
        if (space) return
        space = true
        text += ' '
      } else {
        space = false
        text += c
      }
      at()
    },
    get text() {
      return text
    }
  }
}

export function itemText(items: PageItem[]): ItemText {
  const s = squasher()
  const item: number[] = []
  const ch: number[] = []
  items.forEach((it, i) => {
    for (let j = 0; j < it.str.length; j++) s.push(it.str[j], () => (item.push(i), ch.push(j)))
    if (it.hasEOL) s.push(' ', () => (item.push(i), ch.push(it.str.length)))
  })
  return { text: s.text, item, ch }
}

export interface LayerText {
  text: string
  at: ({ node: Text; off: number } | null)[]
}

export function layerText(layer: HTMLElement): LayerText {
  const s = squasher()
  const at: LayerText['at'] = []
  const walk = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) {
      const t = n as Text
      const v = t.data
      for (let j = 0; j < v.length; j++) s.push(v[j], () => at.push({ node: t, off: j }))
    } else if ((n as Element).tagName === 'BR') s.push(' ', () => at.push(null))
  }
  return { text: s.text, at }
}

export function selectedSpan(map: LayerText, range: Range): { start: number; end: number } | null {
  let start = -1
  let end = -1
  for (let i = 0; i < map.at.length; i++) {
    const p = map.at[i]
    if (!p) continue
    if (range.isPointInRange(p.node, p.off) && range.isPointInRange(p.node, p.off + 1) && !(p.node === range.endContainer && p.off >= range.endOffset)) {
      if (start < 0) start = i
      end = i + 1
    }
  }
  if (start < 0) return null
  while (end > start && map.text[end - 1] === ' ') end--
  while (start < end && map.text[start] === ' ') start++
  return end > start ? { start, end } : null
}

export const anchorAt = (text: string, s: { start: number; end: number }, page: number): PdfAnchor => ({
  quote: text.slice(s.start, s.end),
  prefix: text.slice(Math.max(0, s.start - CONTEXT_CHARS), s.start),
  suffix: text.slice(s.end, s.end + CONTEXT_CHARS),
  page
})

export function rangeOf(map: LayerText, s: { start: number; end: number }): Range | null {
  let a = s.start
  while (a < s.end && !map.at[a]) a++
  let b = s.end - 1
  while (b >= a && !map.at[b]) b--
  if (a > b) return null
  const r = document.createRange()
  r.setStart(map.at[a]!.node, map.at[a]!.off)
  r.setEnd(map.at[b]!.node, map.at[b]!.off + 1)
  return r
}

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export function boxesOf(map: LayerText, s: { start: number; end: number }, origin: DOMRect, scale: number): Box[] {
  const out: Box[] = []
  let i = s.start
  while (i < s.end) {
    const p = map.at[i]
    if (!p) {
      i++
      continue
    }
    let j = i + 1
    while (j < s.end && map.at[j]?.node === p.node) j++
    const last = map.at[j - 1]!
    const r = document.createRange()
    r.setStart(p.node, p.off)
    r.setEnd(last.node, last.off + 1)
    for (const q of r.getClientRects()) if (q.width > 0.5 && q.height > 0.5) out.push({ x: (q.left - origin.left) / scale, y: (q.top - origin.top) / scale, w: q.width / scale, h: q.height / scale })
    i = j
  }
  return out
}

export function placeAnchor(pages: string[], a: PdfAnchor): { page: number; start: number; end: number } | null {
  const order = pages.map((_, i) => i + 1).sort((x, y) => Math.abs(x - a.page) - Math.abs(y - a.page))
  for (const p of order) {
    const hit = findAnchor(pages[p - 1], a)
    if (hit) return { page: p, ...hit }
  }
  return null
}

export function pointAt(items: PageItem[], map: ItemText, at: number, toView: (x: number, y: number) => number[]): { x: number; y: number } | null {
  const i = map.item[at]
  const it = i === undefined ? undefined : items[i]
  if (!it) return null
  const frac = it.str.length ? Math.min(1, (map.ch[at] + 0.5) / it.str.length) : 0
  const [x, y] = toView(it.transform[4] + frac * it.width, it.transform[5] + (it.height || 8) * 0.35)
  return { x, y }
}

const wordCh = /[\p{L}\p{N}'’_-]/u

export function snapWords(text: string, s: { start: number; end: number }): { start: number; end: number } {
  let { start, end } = s
  while (start > 0 && wordCh.test(text[start - 1]) && wordCh.test(text[start])) start--
  while (end < text.length && wordCh.test(text[end]) && wordCh.test(text[end - 1])) end++
  return { start, end }
}

const KEY = 24

export function narrowLines(source: string, lines: [number, number], quote: string): [number, number] {
  const src = source.split('\n')
  let a = Math.min(lines[0], src.length)
  while (a > 1 && src[a - 2].trim() !== '') a--
  const b = Math.min(lines[1], src.length)
  let flat = ''
  const lineOf: number[] = []
  for (let l = a; l <= b; l++)
    for (const c of src[l - 1].replace(/%.*$/, '').toLowerCase())
      if (/[\p{L}\p{N}]/u.test(c)) {
        flat += c
        lineOf.push(l)
      }
  const q = [...quote.toLowerCase()].filter((c) => /[\p{L}\p{N}]/u.test(c)).join('')
  if (!q) return lines
  const head = q.slice(0, KEY)
  const tail = q.slice(-KEY)
  const i = flat.indexOf(head)
  if (i < 0) return lines
  const j = flat.indexOf(tail, i)
  const from = lineOf[i]
  const to = j < 0 ? b : lineOf[j + tail.length - 1]
  return [from, Math.max(from, to)]
}
