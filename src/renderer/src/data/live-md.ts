export interface MathSpan {
  from: number
  to: number
  texFrom: number
  texTo: number
  display: boolean
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/

export function mathSpans(text: string): MathSpan[] {
  const out: MathSpan[] = []
  const n = text.length
  let i = 0
  let lineStart = true
  let fence: string | null = null
  while (i < n) {
    if (lineStart) {
      const eol = text.indexOf('\n', i)
      const line = text.slice(i, eol < 0 ? n : eol)
      const m = FENCE.exec(line)
      if (fence) {
        if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.slice(m[0].length).trim()) fence = null
        i = eol < 0 ? n : eol + 1
        continue
      }
      if (m) {
        fence = m[1]
        i = eol < 0 ? n : eol + 1
        continue
      }
      lineStart = false
    }
    const c = text[i]
    if (c === '\n') {
      lineStart = true
      i++
      continue
    }
    if (c === '\\') {
      const d = text[i + 1]
      if (d === '(' || d === '[') {
        const close = d === '(' ? '\\)' : '\\]'
        const end = text.indexOf(close, i + 2)
        if (end > i + 2 && (d === '[' || !text.slice(i + 2, end).includes('\n\n'))) {
          out.push({ from: i, to: end + 2, texFrom: i + 2, texTo: end, display: d === '[' })
          i = end + 2
          continue
        }
      }
      i += 2
      continue
    }
    if (c === '`') {
      let k = i
      while (text[k] === '`') k++
      const ticks = text.slice(i, k)
      const end = text.indexOf(ticks, k)
      i = end < 0 ? k : end + ticks.length
      continue
    }
    if (c === '$') {
      if (text[i + 1] === '$') {
        const end = text.indexOf('$$', i + 2)
        if (end > i + 2 && text.slice(i + 2, end).trim()) {
          out.push({ from: i, to: end + 2, texFrom: i + 2, texTo: end, display: true })
          i = end + 2
          continue
        }
        i += 2
        continue
      }
      const end = inlineEnd(text, i)
      if (end > 0) {
        out.push({ from: i, to: end + 1, texFrom: i + 1, texTo: end, display: false })
        i = end + 1
        continue
      }
    }
    i++
  }
  return out
}

function inlineEnd(text: string, open: number): number {
  const first = text[open + 1]
  if (!first || /\s/.test(first) || first === '$') return -1
  for (let k = open + 1; k < text.length; k++) {
    const c = text[k]
    if (c === '\\') {
      k++
      continue
    }
    if ((c === '\n' && text[k + 1] === '\n') || c === '`') return -1
    if (c === '$') {
      if (/\s/.test(text[k - 1]) || /\d/.test(text[k + 1] ?? '')) return -1
      return k
    }
  }
  return -1
}

export const touches = (ranges: readonly { from: number; to: number }[], from: number, to: number): boolean => ranges.some((r) => r.from <= to && r.to >= from)

export function minimalChange(a: string, b: string): { from: number; to: number; insert: string } | null {
  if (a === b) return null
  let s = 0
  const max = Math.min(a.length, b.length)
  while (s < max && a.charCodeAt(s) === b.charCodeAt(s)) s++
  let e = 0
  while (e < max - s && a.charCodeAt(a.length - 1 - e) === b.charCodeAt(b.length - 1 - e)) e++
  return { from: s, to: a.length - e, insert: b.slice(s, b.length - e) }
}

export function newIds(seen: ReadonlySet<string> | null, ids: readonly string[]): string[] {
  return seen ? ids.filter((id) => !seen.has(id)) : []
}
