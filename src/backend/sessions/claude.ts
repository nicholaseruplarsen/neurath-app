import { open, readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { SessionItem, SessionSummary, ToolItem } from '../../shared/sessions'
import type { FullTranscript } from './present'
import { claudeToolView, withStructuredPatch } from '../../shared/tools'
import type { Attachment, AttachmentData } from '../../shared/attachments'
import { createHash } from 'node:crypto'
import { imageSize } from '../attachments'
import { eachLine, parse, readLines } from './jsonl'
import type { Rewind } from '../chats'
import { dropper } from '../rewind'
import { goalCheckEnd, goalNotMet, goalOf, goalOfFeedback, isGoalCheck } from '../../shared/goal'

const BRANCH = /"gitBranch":"([^"]+)"/

export async function listClaudeFiles(claudeDir: string): Promise<string[]> {
  const root = join(claudeDir, 'projects')
  const dirs = await readdir(root, { withFileTypes: true }).catch(() => [])
  const files: string[] = []
  for (const d of dirs) {
    if (!d.isDirectory()) continue
    const entries = await readdir(join(root, d.name), { withFileTypes: true }).catch(() => [])
    for (const e of entries) if (e.isFile() && e.name.endsWith('.jsonl')) files.push(join(root, d.name, e.name))
  }
  return files
}

export function isPlumbing(text: string): boolean {
  return /^<(command-|local-command-|system-reminder|bash-|task-notification|past-sessions>)|^Iteration mode is (ON|now OFF) for this chat/.test(text.trimStart())
}

const asTyped = (text: string) => text.replace(/\s*<neurath-note>[\s\S]*?<\/neurath-note>\s*/g, '\n\n').trim()

export async function summarizeClaude(path: string): Promise<SessionSummary> {
  const st = await stat(path)
  let customTitle: string | null = null
  let aiTitle: string | null = null
  let firstPrompt: string | null = null
  let lastPrompt: string | null = null
  let queued: string | null = null
  let cwd: string | null = null
  let startedAt: string | null = null
  let cliVersion: string | null = null
  let branch: string | null = null

  let read = 0
  const onLine = (line: string): void => {
    read += line.length + 1
    const b = line.match(BRANCH)
    if (b && b[1] !== 'HEAD') branch = b[1]
    if (line.includes('"custom-title"')) customTitle = parse(line)?.customTitle ?? customTitle
    else if (line.includes('"ai-title"')) aiTitle = parse(line)?.aiTitle ?? aiTitle
    else if (!lastPrompt && line.includes('"last-prompt"')) lastPrompt = parse(line)?.lastPrompt ?? null
    else if (!queued && line.includes('"queue-operation"')) queued = parse(line)?.content ?? null
    else if (!firstPrompt && line.includes('"type":"user"')) {
      const o = parse(line)
      const content = o?.message?.content
      const c = Array.isArray(content) ? content.filter((b: any) => b?.type === 'text' && typeof b.text === 'string' && !isPlumbing(b.text)).map((b: any) => b.text).join('\n') : content
      if (o && !o.isMeta && !o.isSidechain && typeof c === 'string' && c.trim() && !isPlumbing(c)) firstPrompt = c
    }
    if ((!cwd || !startedAt) && line.includes('"cwd"')) {
      const o = parse(line)
      cwd ??= o?.cwd ?? null
      startedAt ??= o?.timestamp ?? null
      cliVersion ??= o?.version ?? null
    }
  }
  const edge = 256 * 1024
  await eachLine(path, (line) => {
    onLine(line)
    return !(read >= edge && firstPrompt && cwd && startedAt)
  })
  if (read < st.size - edge) await eachLine(path, onLine, { start: st.size - edge })

  const prompt = firstPrompt ?? lastPrompt ?? queued
  const title = customTitle ?? aiTitle ?? (prompt ? oneLine(prompt) : 'Untitled session')
  return {
    provider: 'claude-code',
    id: basename(path, '.jsonl'),
    title,
    cwd,
    branch,
    updatedAt: st.mtime.toISOString(),
    startedAt,
    cliVersion,
    path,
    sizeBytes: st.size
  }
}

export async function readClaude(path: string, summary: SessionSummary, opts: { sidechain?: boolean; rewinds?: Rewind[]; until?: string } = {}): Promise<FullTranscript> {
  return (await readClaudeFrom(path, claudeReader(summary, opts), 0)).reader.transcript
}

export interface ClaudeRead {
  reader: ClaudeReader
  offset: number
}

export async function readClaudeFrom(path: string, reader: ClaudeReader, offset: number): Promise<ClaudeRead> {
  return { reader, offset: await readLines(path, offset, reader.line) }
}

export interface ClaudeReader {
  transcript: FullTranscript
  line: (line: string) => boolean | void
  state: () => ReaderState
}

export interface ReaderState {
  items: SessionItem[]
  lastAssistantId: string | null
  lastCommand: string | null
  goalReported: boolean
}

export function claudeReader(summary: SessionSummary, opts: { sidechain?: boolean; rewinds?: Rewind[]; until?: string } = {}, from?: ReaderState): ClaudeReader {
  const items: SessionItem[] = from?.items ?? []
  const lastReport = (list: SessionItem[]): string | undefined => {
    for (let i = list.length - 1; i >= 0; i--) {
      const it = list[i]
      if (it.kind === 'message') return it.role === 'assistant' && it.text.trim() ? it.text.trim().slice(0, 4000) : undefined
    }
    return undefined
  }
  const tools = new Map<string, ToolItem>()
  for (const it of items) if (it.kind === 'tool' && it.id) tools.set(it.id, it)
  let lastAssistantId: string | null = from?.lastAssistantId ?? null
  let lastCommand: string | null = from?.lastCommand ?? null
  let goalReported = from?.goalReported ?? false
  const dropped = opts.rewinds?.length ? dropper(opts.rewinds) : null

  const line = (line: string): boolean | void => {
    const o = parse(line)
    if (!o || (o.isSidechain && !opts.sidechain)) return
    if (dropped?.(o)) return
    readRecord(o)
    if (opts.until && o.uuid === opts.until) return false
  }
  function readRecord(o: any): void {
    const time: string | null = o.timestamp ?? null

    if (o.type === 'system' && o.subtype === 'compact_boundary') {
      const m = o.compactMetadata ?? {}
      const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))
      const sizes = typeof m.preTokens === 'number' && typeof m.postTokens === 'number' ? ` · ${k(m.preTokens)} → ${k(m.postTokens)} tokens` : typeof m.preTokens === 'number' ? ` · was ${k(m.preTokens)} tokens` : ''
      items.push({ kind: 'event', time, text: `Context compacted${m.trigger === 'auto' ? ' automatically' : ''}${sizes}` })
      lastAssistantId = null
      return
    }
    if (o.type === 'system' && o.subtype === 'stop_hook_summary' && isGoalCheck(o)) {
      const text = goalCheckEnd(o, goalReported)
      goalReported = false
      if (text) {
        const goal = goalOf(o)
        const report = text === 'Goal met' ? lastReport(items) : undefined
        items.push({ kind: 'event', time, text, ...(goal ? { goal } : {}), ...(report ? { how: report } : {}) })
      }
      return
    }
    if (o.type === 'system' && typeof o.neurathModelSwitch?.to === 'string') {
      items.push({ kind: 'event', time, text: `Model · ${o.neurathModelSwitch.from} → ${o.neurathModelSwitch.to}` })
      lastAssistantId = null
      return
    }
    if (o.type === 'system' && o.subtype === 'local_command' && typeof o.content === 'string') {
      const out = /<local-command-(?:stdout|stderr)>([\s\S]*?)<\/local-command-(?:stdout|stderr)>/.exec(o.content)
      if (out) {
        items.push({ kind: 'message', role: 'assistant', time, text: out[1].trim() || '(the command printed nothing)', ...(lastCommand ? { command: lastCommand } : {}) })
        lastAssistantId = null
      }
      return
    }
    if (o.type === 'user' && !o.isMeta && typeof o.message?.content === 'string' && o.message.content.includes('<command-name>')) {
      const name = /<command-name>([^<]+)<\/command-name>/.exec(o.message.content)?.[1]?.trim()
      const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(o.message.content)?.[1]?.trim()
      if (name) {
        lastCommand = name.startsWith('/') ? name : `/${name}`
        items.push({ kind: 'message', role: 'user', time, text: args ? `${lastCommand} ${args}` : lastCommand, ...(o.uuid ? { id: o.uuid } : {}) })
        lastAssistantId = null
        return
      }
    }
    if (o.type === 'user' && o.isMeta && typeof o.message?.content === 'string') {
      const text = goalNotMet(o.message.content)
      if (text) {
        goalReported = true
        const goal = goalOfFeedback(o.message.content)
        items.push({ kind: 'event', time, text, ...(goal ? { goal } : {}) })
        return
      }
    }
    if (o.type === 'attachment' && o.attachment?.type === 'queued_command') {
      const prompt = o.attachment.prompt
      const blocks = typeof prompt === 'string' ? [{ type: 'text', text: prompt }] : Array.isArray(prompt) ? prompt : []
      const texts = blocks.filter((b: any) => b?.type === 'text' && typeof b.text === 'string' && !isPlumbing(b.text)).map((b: any) => b.text)
      const attachments: Attachment[] = []
      for (const block of blocks) {
        const a = block?.type === 'image' || block?.type === 'document' ? blockAttachment(block, attachments.length) : null
        if (a) attachments.push(a.attachment)
      }
      if (texts.length || attachments.length) {
        lastAssistantId = null
        const id = o.attachment.source_uuid ?? o.uuid
        items.push({ kind: 'message', role: 'user', time, text: asTyped(texts.join('\n\n')), ...(attachments.length ? { attachments } : {}), ...(id ? { id } : {}) })
      }
      return
    }
    if (o.type !== 'user' && o.type !== 'assistant') return
    const content = o.message?.content

    if (o.type === 'user') {
      lastAssistantId = null
      if (o.isMeta || o.isCompactSummary) return
      if (typeof content === 'string') {
        if (!isPlumbing(content)) items.push({ kind: 'message', role: 'user', time, text: asTyped(content), ...(o.uuid ? { id: o.uuid } : {}) })
        return
      }
      const texts: string[] = []
      const attachments: Attachment[] = []
      for (const block of Array.isArray(content) ? content : []) {
        if (block.type === 'tool_result') {
          const tool = tools.get(block.tool_use_id)
          if (tool) settleClaudeTool(tool, block, time, o.toolUseResult)
        } else if (block.type === 'text' && !isPlumbing(block.text)) {
          texts.push(block.text)
        } else if (block.type === 'image' || block.type === 'document') {
          const a = blockAttachment(block, attachments.length)
          if (a) attachments.push(a.attachment)
        }
      }
      if (texts.length || attachments.length)
        items.push({ kind: 'message', role: 'user', time, text: asTyped(texts.join('\n\n')), ...(attachments.length ? { attachments } : {}), ...(o.uuid ? { id: o.uuid } : {}) })
      return
    }

    for (const block of Array.isArray(content) ? content : []) {
      if (block.type === 'text' && block.text.trim()) {
        const prev = items[items.length - 1]
        if (prev?.kind === 'message' && prev.role === 'assistant' && lastAssistantId === o.message.id) {
          prev.text += `\n\n${block.text}`
        } else {
          items.push({ kind: 'message', role: 'assistant', time, text: block.text, ...(typeof o.message.model === 'string' && o.message.model !== '<synthetic>' ? { model: o.message.model } : {}) })
        }
        lastAssistantId = o.message.id
      } else if (block.type === 'tool_use') {
        const tool = claudeTool(block, time, o.cwd ?? null)
        tools.set(block.id, tool)
        items.push(tool)
        lastAssistantId = null
      }
    }
  }

  const transcript: FullTranscript = {
    summary,
    items,
    resumeCommand: summary.cwd ? `cd ${shellQuote(summary.cwd)} && claude --resume ${summary.id}` : `claude --resume ${summary.id}`
  }
  return { transcript, line, state: () => ({ items, lastAssistantId, lastCommand, goalReported }) }
}

export function claudeTool(block: { id?: string; name: string; input?: unknown }, time: string | null, cwd: string | null): ToolItem {
  return {
    kind: 'tool',
    id: block.id,
    name: block.name,
    args: JSON.stringify(block.input ?? {}),
    time,
    status: 'pending',
    output: '',
    cwd,
    view: claudeToolView(block.name, block.input)
  }
}

export function settleClaudeTool(tool: ToolItem, block: { content?: unknown; is_error?: boolean }, time: string | null, result?: unknown): void {
  tool.output = textOf(block.content)
  tool.status = block.is_error ? 'error' : 'ok'
  tool.ended = time
  tool.view = withStructuredPatch(tool.view, result)
  const images = (Array.isArray(block.content) ? block.content : []).map((b, i) => (b?.type === 'image' ? blockAttachment(b, i)?.attachment : null)).filter((a): a is Attachment => !!a)
  if (images.length) tool.images = images
}

function sha256(data: string, encoding: 'base64' | 'utf8'): { id: string; bytes: Buffer } {
  const bytes = Buffer.from(data, encoding)
  return { id: createHash('sha256').update(bytes).digest('hex'), bytes }
}

function blockAttachment(block: any, index: number): { attachment: Attachment; bytes: Buffer } | null {
  const src = block?.source
  if (!src || typeof src.data !== 'string') return null
  if (block.type === 'image' && src.type === 'base64') {
    const { id, bytes } = sha256(src.data, 'base64')
    const size = imageSize(src.media_type, bytes)
    return { attachment: { id, name: `Image ${index + 1}`, kind: 'image', mediaType: src.media_type, size: bytes.length, ...size }, bytes }
  }
  if (block.type === 'document' && src.type === 'base64' && src.media_type === 'application/pdf') {
    const { id, bytes } = sha256(src.data, 'base64')
    return { attachment: { id, name: block.title || 'Document.pdf', kind: 'pdf', mediaType: 'application/pdf', size: bytes.length }, bytes }
  }
  if (block.type === 'document' && src.type === 'text') {
    const { id, bytes } = sha256(src.data, 'utf8')
    return { attachment: { id, name: block.title || 'Text document', kind: 'text', mediaType: 'text/plain', size: bytes.length }, bytes }
  }
  return null
}

function lineAttachments(line: string): Map<string, AttachmentData> {
  const out = new Map<string, AttachmentData>()
  if (!line.includes('"type":"user"') || !(line.includes('"image"') || line.includes('"document"'))) return out
  const content = parse(line)?.message?.content
  for (const block of (Array.isArray(content) ? content : []).flatMap((b: any) => (b?.type === 'tool_result' && Array.isArray(b.content) ? b.content : [b]))) {
    const a = blockAttachment(block, 0)
    if (a) out.set(a.attachment.id, { mediaType: a.attachment.mediaType, data: a.bytes.toString('base64') })
  }
  return out
}

const attachmentIndex = new Map<string, { ino: number; offset: number; at: Map<string, [number, number]>; busy: Promise<unknown> }>()
const SOURCE = Buffer.from('"source":')
const INDEX_CHUNK = 8 * 1024 * 1024

export async function readClaudeAttachment(path: string, attachmentId: string): Promise<AttachmentData | null> {
  let st: { size: number; ino: number }
  try {
    st = await stat(path)
  } catch {
    return null
  }
  let ix = attachmentIndex.get(path)
  if (!ix || ix.ino !== st.ino || st.size < ix.offset) {
    ix = { ino: st.ino, offset: 0, at: new Map(), busy: Promise.resolve() }
    attachmentIndex.set(path, ix)
  }
  const index = ix
  if (!index.at.has(attachmentId) && st.size > index.offset) {
    index.busy = index.busy.then(async () => {
      if (!index.at.has(attachmentId)) index.offset = await indexAttachments(path, index.offset, index.at)
    })
    await index.busy.catch(() => undefined)
  }
  const span = index.at.get(attachmentId)
  if (!span) return null
  const fh = await open(path, 'r')
  try {
    const buf = Buffer.alloc(span[1] - span[0])
    await fh.read(buf, 0, buf.length, span[0])
    return lineAttachments(buf.toString('utf8')).get(attachmentId) ?? null
  } finally {
    await fh.close()
  }
}

async function indexAttachments(path: string, start: number, at: Map<string, [number, number]>): Promise<number> {
  const fh = await open(path, 'r')
  try {
    let pos = start
    let carry: Buffer | null = null
    let base = start
    for (;;) {
      const chunk = Buffer.allocUnsafe(INDEX_CHUNK)
      const { bytesRead } = await fh.read(chunk, 0, INDEX_CHUNK, pos)
      if (!bytesRead) return base
      pos += bytesRead
      const data: Buffer = carry ? Buffer.concat([carry, chunk.subarray(0, bytesRead)]) : chunk.subarray(0, bytesRead)
      const lastNl = data.lastIndexOf(10)
      for (let s = data.indexOf(SOURCE); s >= 0 && s < lastNl; ) {
        const ls = data.lastIndexOf(10, s) + 1
        const le = data.indexOf(10, s)
        for (const id of lineAttachments(data.toString('utf8', ls, le)).keys()) at.set(id, [base + ls, base + le])
        s = data.indexOf(SOURCE, le + 1)
      }
      const used = lastNl + 1
      base += used
      carry = used < data.length ? Buffer.from(data.subarray(used)) : null
    }
  } finally {
    await fh.close()
  }
}

export function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((c) => (c?.type === 'text' ? c.text : c?.type ? `[${c.type}]` : '')).join('\n')
  return ''
}

export function oneLine(text: string): string {
  const markup = /<[a-z][^>]*>/i.test(text)
  let s = text
    .replace(/<[^>]*>/g, ' ')
    .replace(/@"[^"]*"|@\/\S+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (markup)
    s = s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m
    })
  return s.length > 80 ? `${s.slice(0, 79)}…` : s
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

export function shellQuote(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`
}
