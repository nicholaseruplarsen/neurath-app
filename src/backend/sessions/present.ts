import type { SearchMatch, SessionItem, SessionTranscript, ShownItem, WorkTime } from '../../shared/sessions'

type Caps = { text: number; output: number; viewArgs: number; command: number; args: number; diff: number }

const SHOWN = {
  items: 300,
  text: 6_000,
  output: 800,
  viewArgs: 200,
  command: 800,
  args: 2_000,
  diff: 1_500
} as const

const OLDER_THAN_NEWEST_PAGE: Caps = { text: 600, output: 200, viewArgs: 200, command: 200, args: 200, diff: 0 }

const PAGE_BYTES = 240_000
const PAGE_BYTES_BESIDE_GAP = 120_000
const WINDOW_BYTES = 200_000
const WINDOW_MAX_BYTES = 300_000

const DRAWN_FROM_VIEW = new Set(['shell', 'edit', 'read', 'search', 'web'])

function shortenTool(item: Extract<SessionItem, { kind: 'tool' }>, index: number, caps: Caps): ShownItem {
  let clipped: ShownItem['clipped']
  let { output, args, view } = item
  const argsMax = view && DRAWN_FROM_VIEW.has(view.kind) ? caps.viewArgs : caps.args
  if (output.length > caps.output) {
    clipped = { field: 'output', chars: output.length }
    output = cut(output, caps.output)
  }
  if (args.length > argsMax) {
    clipped ??= { field: view && DRAWN_FROM_VIEW.has(view.kind) ? 'raw' : 'args', chars: args.length }
    args = cut(args, argsMax)
  }
  if (view?.command && view.command.length > caps.command) {
    if (!clipped || clipped.field === 'raw') clipped = { field: 'args', chars: item.args.length }
    view = { ...view, command: cut(view.command, caps.command) }
  }
  if (view?.files?.some((f) => f.hunks || f.content !== undefined) && JSON.stringify(view.files).length > caps.diff) {
    if (!clipped || clipped.field === 'raw') clipped = { field: 'args', chars: item.args.length }
    view = { ...view, files: view.files.map(({ hunks: _h, content: _c, ...f }) => f) }
  }
  return clipped ? { ...item, output, args, view, index, clipped } : { ...item, index }
}

export interface FullTranscript extends Omit<SessionTranscript, 'items' | 'omitted'> {
  items: SessionItem[]
}

function cut(s: string, max: number): string {
  let end = max
  const code = s.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end--
  return s.slice(0, end)
}

function shorten(item: SessionItem, index: number, caps: Caps): ShownItem {
  if (item.kind === 'message' && item.text.length > caps.text) return { ...item, text: cut(item.text, caps.text), index, clipped: { field: 'text', chars: item.text.length } }
  if (item.kind === 'tool') return shortenTool(item, index, caps)
  return { ...item, index }
}

export function present(t: FullTranscript, limit: number = SHOWN.items, span?: number): SessionTranscript {
  const start = Math.max(0, t.items.length - Math.max(1, limit))
  const reaching = limit > SHOWN.items
  const items: ShownItem[] = []
  let bytes = 0
  let from = t.items.length
  while (from > start) {
    const item = shorten(t.items[from - 1], from - 1, SHOWN)
    const size = JSON.stringify(item).length
    if (items.length && bytes + size > (reaching ? PAGE_BYTES_BESIDE_GAP : PAGE_BYTES)) break
    items.push(item)
    bytes += size
    from--
  }
  items.reverse()
  if (!reaching || from === start) return { ...t, items, omitted: from, worked: workTime(t.items) }
  const asked = Math.min(from, start + Math.max(1, span ?? SHOWN.items))
  const window: ShownItem[] = []
  let near = 0
  for (let i = start; i < asked; i++) {
    const shown = shorten(t.items[i], i, near < WINDOW_BYTES ? SHOWN : OLDER_THAN_NEWEST_PAGE)
    const size = JSON.stringify(shown).length
    if (window.length && near + size > WINDOW_MAX_BYTES) break
    window.push(shown)
    near += size
  }
  const end = start + window.length
  if (end >= from) return { ...t, items: [...window, ...items], omitted: start, worked: workTime(t.items) }
  const gap: ShownItem = { kind: 'event', time: null, text: `${from - end} items not loaded`, gap: { from: end, to: from }, index: -1 }
  return { ...t, items: [...window, gap, ...items], omitted: start, worked: workTime(t.items) }
}

export function workTime(items: SessionItem[]): WorkTime {
  let beforeMs = 0
  let start: number | null = null
  let end: number | null = null
  for (const item of items) {
    const at = item.time ? Date.parse(item.time) : NaN
    if (item.kind === 'message' && item.role === 'user' && Number.isFinite(at)) {
      if (start !== null && end !== null && end > start) beforeMs += end - start
      start = at
      end = at
      continue
    }
    if (start === null) continue
    const ended = item.kind === 'tool' && item.ended ? Date.parse(item.ended) : NaN
    for (const t of [at, ended]) if (Number.isFinite(t) && t > (end ?? 0)) end = t
  }
  return { beforeMs, lastStart: start === null ? null : new Date(start).toISOString(), lastEnd: end === null ? null : new Date(end).toISOString() }
}

const SNIPPET = 60
const MAX_MATCHES = 1000

export function search(t: FullTranscript, query: string): SearchMatch[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const matches: SearchMatch[] = []
  const scan = (index: number, field: SearchMatch['field'], text: string) => {
    const lower = text.toLowerCase()
    for (let at = lower.indexOf(q); at >= 0 && matches.length < MAX_MATCHES; at = lower.indexOf(q, at + q.length)) {
      const from = Math.max(0, at - SNIPPET)
      const snippet = text.slice(from, at + q.length + SNIPPET).replace(/\s+/g, ' ')
      const prefix = text.slice(from, at).replace(/\s+/g, ' ')
      matches.push({ index, field, snippet, at: prefix.length, length: q.length, offset: at })
    }
  }
  t.items.forEach((item, index) => {
    if (item.kind === 'message') {
      scan(index, 'text', item.text)
      for (const a of item.attachments ?? []) scan(index, 'attachment', a.name)
    } else if (item.kind === 'tool') {
      scan(index, 'args', item.view?.command ?? item.args)
      scan(index, 'output', item.output)
    } else scan(index, 'text', item.text)
  })
  return matches
}

function fence(text: string, lang = ''): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length))
  const f = '`'.repeat(longest + 1)
  return `${f}${lang}\n${text}\n${f}`
}

export function exportMarkdown(t: FullTranscript, speaker: (role: 'user' | 'assistant') => string): string {
  const s = t.summary
  const out = [
    `# ${s.title}`,
    '',
    `- ${s.provider === 'codex' ? 'Codex thread' : 'Claude Code session'}: \`${s.id}\``,
    ...(s.cwd ? [`- Folder: \`${s.cwd}\``] : []),
    `- Exported from Neurath on ${new Date().toISOString()}`,
    ''
  ]
  for (const item of t.items) {
    if (item.kind === 'message') {
      out.push(`## ${speaker(item.role)}${item.time ? ` · ${item.time}` : ''}`, '', item.text, '')
      if (item.attachments?.length) out.push('Attachments:', ...item.attachments.map((a) => `- ${a.name} (${a.mediaType}, ${a.size} bytes, sha256 ${a.id})`), '')
    } else if (item.kind === 'tool') {
      const state = item.status === 'pending' ? 'no result' : item.status === 'error' ? 'failed' : 'completed'
      out.push(`### Tool: ${item.name} (${state})${item.time ? ` · ${item.time}` : ''}`, '', fence(item.args, 'json'), '')
      if (item.output) out.push('Output:', '', fence(item.output), '')
    } else {
      out.push(`*${item.text}${item.time ? ` · ${item.time}` : ''}*`, '')
    }
  }
  return out.join('\n')
}

const CARD_TEXT = 400
const CARD_COMMAND = 300
const keepsArgs = (name: string) => name.startsWith('mcp__ccd_turn__')

export function cardTranscript(t: SessionTranscript): SessionTranscript {
  const items = t.items.map((item): ShownItem => {
    if (item.kind === 'tool') {
      const v = item.view
      return {
        ...item,
        args: keepsArgs(item.name) ? item.args : '',
        output: '',
        view: v && { kind: v.kind, description: v.description, subject: v.subject, command: v.command?.slice(0, CARD_COMMAND), files: v.files?.map((f) => ({ path: f.path, action: f.action, to: f.to, lines: f.lines })) }
      }
    }
    if (item.kind === 'message') return { ...item, text: item.text.slice(0, CARD_TEXT), attachments: undefined, recalled: undefined }
    return item
  })
  return { ...t, items }
}
