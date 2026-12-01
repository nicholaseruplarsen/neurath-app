import { useEffect, useRef, type RefObject } from 'react'

export const QUOTE_EVENT = 'neurath:quote'

export interface QuoteDetail {
  text: string
  index?: number
  clipped?: boolean
  cold?: boolean
  from?: string
}

export function messageSender(node: Node | null | undefined): string | undefined {
  const el = node instanceof Element ? node : node?.parentElement
  return el?.closest<HTMLElement>('.t-msg')?.dataset.sender || undefined
}

export function asQuote(text: string): string {
  return `${text
    .trim()
    .split('\n')
    .map((line) => `> ${line}`.trimEnd())
    .join('\n')}\n\n`
}

export function replyQuote(text: string): string {
  return text.trim().replace(/\n{3,}/g, '\n\n')
}

export function splitReply(text: string): { quote: string; body: string } | null {
  if (!text.startsWith('>')) return null
  const lines = text.split('\n')
  let n = 0
  while (n < lines.length && lines[n].startsWith('>')) n++
  const quote = lines.slice(0, n).map((l) => l.replace(/^> ?/, '')).join('\n').trim()
  if (!quote) return null
  return { quote, body: lines.slice(n).join('\n').trim() }
}

export function quoteKey(text: string): string {
  return text.replace(/\]\([^)]*\)/g, ']').replace(/[^\p{L}]+/gu, '').toLowerCase()
}

export function findQuoted(from: HTMLElement, quote: string): HTMLElement | null {
  const key = quoteKey(quote).slice(0, 80)
  const transcript = from.closest('.transcript')
  const self = from.closest('.t-msg')
  if (!key || !transcript || !self) return null
  const before = [...transcript.querySelectorAll<HTMLElement>('.t-msg')].filter((m) => m !== self && m.compareDocumentPosition(self) & Node.DOCUMENT_POSITION_FOLLOWING)
  const holds = (m: HTMLElement) => quoteKey(m.dataset.markdown ?? '').includes(key) || quoteKey(m.querySelector<HTMLElement>('.t-msg-body')?.innerText ?? '').includes(key)
  return before.reverse().find(holds) ?? null
}

export function quoteSender(near: HTMLElement, quote: string): string | null {
  const key = quoteKey(quote).slice(0, 80)
  let root: HTMLElement | null = near.parentElement
  while (root && !root.querySelector('.transcript')) root = root.parentElement
  if (!key || !root) return null
  const holds = (m: HTMLElement) => quoteKey(m.dataset.markdown ?? '').includes(key) || quoteKey(m.querySelector<HTMLElement>('.t-msg-body')?.innerText ?? '').includes(key)
  const found = [...root.querySelectorAll<HTMLElement>('.transcript .t-msg')].reverse().find(holds)
  if (!found) return null
  return found.dataset.sender ?? null
}

const BLOCK = /^(P|DIV|SECTION|ARTICLE|LI|TABLE)$/

export function rangeMarkdown(range: Range): string {
  const common = range.commonAncestorContainer
  if ((common instanceof Element ? common : common.parentElement)?.closest('pre')) return range.toString()
  const list = common instanceof Element && /^(UL|OL)$/.test(common.tagName) ? common : null
  const root = document.createElement(list ? list.tagName : 'div')
  if (list instanceof HTMLOListElement && root instanceof HTMLOListElement) root.start = list.start
  root.appendChild(range.cloneContents())
  const md = toMarkdown(root).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return md || range.toString().trim()
}

export function htmlMarkdown(html: string): string {
  const root = document.createElement('div')
  root.innerHTML = html
  root.querySelectorAll('meta, style, script').forEach((n) => n.remove())
  return toMarkdown(root).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

let copyInstalled = false

export function installMarkdownCopy(): void {
  if (copyInstalled) return
  copyInstalled = true
  document.addEventListener('copy', (e) => {
    const s = document.getSelection()
    if (!s || s.isCollapsed || s.rangeCount === 0 || !e.clipboardData) return
    const range = s.getRangeAt(0)
    const inMessage = (n: Node) => (n instanceof Element ? n : n.parentElement)?.closest('.message-content')
    if (!inMessage(range.startContainer) || !inMessage(range.endContainer)) return
    const md = rangeMarkdown(range)
    if (!md) return
    const holder = document.createElement('div')
    holder.appendChild(range.cloneContents())
    e.clipboardData.setData('text/plain', md)
    e.clipboardData.setData('text/html', holder.innerHTML)
    e.preventDefault()
  })
}

function toMarkdown(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').replace(/\s+/g, ' ')
  if (!(node instanceof Element)) return ''
  const el = node
  if (el.classList.contains('katex')) {
    const tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent
    if (tex) return el.closest('.katex-display') ? `\n\n$$${tex}$$\n\n` : `$${tex}$`
  }
  if (el.matches('button, svg, style, script, [aria-hidden="true"]')) return ''
  const inner = () => [...el.childNodes].map(toMarkdown).join('')
  const tag = el.tagName
  switch (tag) {
    case 'BR':
      return '\n'
    case 'HR':
      return '\n\n---\n\n'
    case 'STRONG':
    case 'B': {
      const t = inner().trim()
      return t ? `**${t}**` : ''
    }
    case 'EM':
    case 'I': {
      const t = inner().trim()
      return t ? `*${t}*` : ''
    }
    case 'DEL':
    case 'S':
      return `~~${inner()}~~`
    case 'CODE':
      return `\`${el.textContent ?? ''}\``
    case 'PRE': {
      const code = el.querySelector('code')
      const lang = /language-(\S+)/.exec(code?.className ?? '')?.[1] ?? ''
      return `\n\n\`\`\`${lang}\n${((code ?? el).textContent ?? '').replace(/\n$/, '')}\n\`\`\`\n\n`
    }
    case 'A': {
      const href = el.getAttribute('href') ?? ''
      const t = inner()
      return /^(https?:|mailto:)/.test(href) && href !== t ? `[${t}](${href})` : t
    }
    case 'UL':
    case 'OL': {
      const start = el instanceof HTMLOListElement ? el.start || 1 : 1
      const lines = [...el.children]
        .filter((c) => c.tagName === 'LI')
        .map((li, i) => {
          const marker = tag === 'OL' ? `${start + i}. ` : '- '
          const body = [...li.childNodes].map(toMarkdown).join('').trim().replace(/\n{2,}/g, '\n')
          return marker + body.split('\n').join(`\n${' '.repeat(marker.length)}`)
        })
      return `\n\n${lines.join('\n')}\n\n`
    }
    case 'BLOCKQUOTE':
      return `\n\n${inner().trim().split('\n').map((l) => `> ${l}`.trimEnd()).join('\n')}\n\n`
    case 'TR':
      return `\n| ${[...el.children].map((c) => toMarkdown(c).trim()).join(' | ')} |`
    default: {
      const h = /^H([1-6])$/.exec(tag)
      if (h) return `\n\n${'#'.repeat(Number(h[1]))} ${inner().trim()}\n\n`
      return BLOCK.test(tag) ? `\n\n${inner().trim()}\n\n` : inner()
    }
  }
}

export function useQuoteTarget(ref: RefObject<HTMLElement | null>, onQuote: (quote: QuoteDetail) => void): void {
  const latest = useRef(onQuote)
  latest.current = onQuote
  useEffect(() => {
    const take = (e: Event) => {
      if (ref.current?.contains(e.target as Node)) latest.current((e as CustomEvent<QuoteDetail>).detail)
    }
    document.addEventListener(QUOTE_EVENT, take)
    return () => document.removeEventListener(QUOTE_EVENT, take)
  }, [ref])
}
