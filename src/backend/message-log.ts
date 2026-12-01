import { createHash } from 'node:crypto'
import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { ChatRegistry } from './chats'
import { agentNames, messagesFile } from './inbox'
import type { InboxMessage } from '../shared/inbox'

export interface LoggedMessage {
  id: string
  at: string
  kind: string
  from: string
  to: string
  fromName: string | null
  toName: string | null
  text: string
  src: string
}

export const SCRIPT = 'script:'
const TAGS = ['from-coordinator', 'from-jarvis', 'agent-message', 'task-update', 'chat-update', 'from-orchestrator', 'relay'] as const
const NEEDLES = TAGS.map((t) => Buffer.from(`":"<${t}`))
const USER = Buffer.from('"type":"user"')
const TAG_RE = new RegExp(`(?:^|\\n)<(${TAGS.join('|')})((?:\\s+[\\w-]+="[^"]*")*)\\s*>\\n?([\\s\\S]*?)\\n?</\\1>`, 'g')
const CHUNK = 4 << 20
const MAX_LINE = 64 << 20

const historyDir = (dir: string) => join(dir, 'history')
export const messageLogFile = (dir: string) => join(historyDir(dir), 'messages.jsonl')
const cursorsFile = (dir: string) => join(historyDir(dir), 'cursors.json')
const lockFile = (dir: string) => join(historyDir(dir), 'scan.lock')
const projectsDir = () => join(process.env.HARNESS_CLAUDE_DIR || process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects')

type Cursor = { size: number; offset: number; users: boolean }
const PARSER = 2

const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

function attrs(s: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of s.matchAll(/([\w-]+)="([^"]*)"/g)) out[m[1]] = unescape(m[2])
  return out
}

function bodyOf(inner: string): string {
  const t = inner.trim()
  const cut = t.indexOf('\n\n')
  return cut > 0 && /^From .*not from Owner\.|^Jarvis, Owner’s chief of staff/.test(t.slice(0, cut)) ? t.slice(cut + 2).trim() : t
}

const hash = (...parts: string[]) => createHash('sha1').update(parts.join('\u0000')).digest('hex').slice(0, 12)

class Directory {
  ids: string[]
  names: Record<string, string>
  jarvis: string | null
  constructor(dir: string, repo: string, transcripts: string[]) {
    const chats = new ChatRegistry(dir).read()
    this.names = Object.fromEntries(chats.filter((c) => c.title).map((c) => [c.id, c.title!]))
    for (const [id, n] of Object.entries(agentNames(dir, repo))) this.names[id] = n.name
    this.jarvis = chats.find((c) => c.scope === 'jarvis')?.id ?? null
    this.ids = [...new Set([...chats.map((c) => c.id), ...transcripts.map((p) => basename(p, '.jsonl'))])]
  }
  full(ref: string): string {
    if (ref.length >= 36) return ref
    const hits = this.ids.filter((id) => id.startsWith(ref))
    return hits.length === 1 ? hits[0] : ref
  }
  name(id: string): string | null {
    return id === 'you' ? 'Owner' : (this.names[id] ?? null)
  }
}

function fromRecord(line: string, to: string, first: boolean, who: Directory, path: string): LoggedMessage[] {
  let rec: { type?: string; isSidechain?: boolean; timestamp?: string; uuid?: string; message?: { content?: unknown } }
  try {
    rec = JSON.parse(line)
  } catch {
    return []
  }
  if (rec.type !== 'user' || rec.isSidechain || !rec.timestamp) return []
  const c = rec.message?.content
  const text = typeof c === 'string' ? c : Array.isArray(c) ? ((c.find((b) => b && b.type === 'text') as { text?: string } | undefined)?.text ?? '') : ''
  if (!text.startsWith('<')) return []
  const out: LoggedMessage[] = []
  let n = 0
  for (const m of text.matchAll(TAG_RE)) {
    n++
    const tag = m[1]
    const a = attrs(m[2])
    let body = bodyOf(m[3])
    let from: string
    let fromName: string | null
    let kind: string
    if (tag === 'from-coordinator') {
      if (!a.chat) continue
      ;[from, fromName, kind] = [who.full(a.chat), a.name ?? null, first && !out.length ? 'start_task' : 'send_to_task']
    } else if (tag === 'from-jarvis') {
      ;[from, fromName, kind] = [a.chat ? who.full(a.chat) : (who.jarvis ?? 'jarvis'), 'Jarvis', a.relayed === 'true' ? 'send_to_orchestrator' : first && !out.length ? 'start_task' : 'message_agent']
    } else if (tag === 'agent-message') {
      if (!a.chat) continue
      if (a.from?.endsWith(' (script)')) continue
      ;[from, fromName, kind] = [who.full(a.chat), a.from ?? null, to === who.jarvis ? 'message_jarvis' : 'message_agent']
    } else if (tag === 'task-update') {
      if (!a.task) continue
      ;[from, fromName, kind] = [who.full(a.task), a.agent ?? a.title ?? null, 'task_update']
    } else if (tag === 'chat-update') {
      if (!a.id) continue
      ;[from, fromName, kind] = [who.full(a.id), a.chat ?? null, 'chat_update']
    } else if (tag === 'relay') {
      if (!a.session) continue
      const note = /<note>\n?([\s\S]*?)<\/note>/.exec(m[3])?.[1] ?? m[3]
      body = unescape(note.split('\n').map((l) => l.trim()).join('\n').trim())
      ;[from, fromName, kind] = [a.session, `Claude app ${a.from ?? 'session'}`, 'relay']
    } else {
      if (!a.chat) continue
      ;[from, fromName, kind] = [who.full(a.chat), a.name ?? null, 'send_to_chat']
    }
    out.push({ id: hash(rec.timestamp, from, rec.uuid ?? body, String(n)), at: rec.timestamp, kind, from, to, fromName: fromName ?? who.name(from), toName: who.name(to), text: body, src: `${path}#${rec.uuid ?? ''}` })
  }
  return out
}

function fromInbox(m: InboxMessage, who: Directory, path: string): LoggedMessage | null {
  if (!m.text) return null
  if (m.from.startsWith(SCRIPT)) return { id: hash('inbox', m.id), at: m.at, kind: 'notify', from: m.from, to: m.to, fromName: `${m.from.slice(SCRIPT.length)} (script)`, toName: who.name(m.to), text: m.text, src: `${path}#${m.id}` }
  if (m.to !== 'you') return null
  return { id: hash('inbox', m.id), at: m.at, kind: `inbox_${m.kind}`, from: m.from, to: 'you', fromName: who.name(m.from), toName: 'Owner', text: m.text, src: `${path}#${m.id}` }
}

const yieldNow = () => new Promise<void>((r) => setImmediate(r))

async function readNew(path: string, cur: Cursor, needles: Buffer[], onLine: (line: string, cur: Cursor) => void): Promise<void> {
  const fh = await open(path, 'r')
  try {
    const size = (await fh.stat()).size
    let carry = Buffer.alloc(0)
    while (cur.offset + carry.length < size) {
      const want = Math.min(CHUNK, size - cur.offset - carry.length)
      const buf = Buffer.alloc(want)
      const { bytesRead } = await fh.read(buf, 0, want, cur.offset + carry.length)
      if (!bytesRead) break
      const all = carry.length ? Buffer.concat([carry, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead)
      const end = all.lastIndexOf(10)
      if (end < 0) {
        carry = all.length > MAX_LINE ? Buffer.alloc(0) : all
        if (all.length > MAX_LINE) cur.offset += all.length
        continue
      }
      const done = all.subarray(0, end + 1)
      if (needles.some((n) => done.includes(n))) for (const line of done.toString('utf8').split('\n')) line && onLine(line, cur)
      else if (!cur.users && done.includes(USER)) cur.users = true
      cur.offset += done.length
      carry = all.subarray(end + 1)
      await yieldNow()
    }
    cur.size = size
  } finally {
    await fh.close()
  }
}

function readCursors(dir: string): Record<string, Cursor> {
  try {
    const c = JSON.parse(readFileSync(cursorsFile(dir), 'utf8')) as { parser?: number; files?: Record<string, Cursor> }
    return c.parser === PARSER ? (c.files ?? {}) : {}
  } catch {
    return {}
  }
}

function writeCursors(dir: string, files: Record<string, Cursor>): void {
  const tmp = `${cursorsFile(dir)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ parser: PARSER, files }))
  renameSync(tmp, cursorsFile(dir))
}

function lock(dir: string): boolean {
  const f = lockFile(dir)
  for (let i = 0; i < 2; i++) {
    try {
      const fd = openSync(f, 'wx')
      writeSync(fd, String(process.pid))
      closeSync(fd)
      return true
    } catch {
      try {
        const pid = Number(readFileSync(f, 'utf8'))
        let alive = false
        try {
          process.kill(pid, 0)
          alive = true
        } catch {
        }
        if (alive && Date.now() - statSync(f).mtimeMs < 15 * 60_000) return false
        unlinkSync(f)
      } catch {
        return false
      }
    }
  }
  return false
}

const seen = { file: '', size: 0, ids: new Set<string>() }
function seenIds(dir: string): Set<string> {
  const f = messageLogFile(dir)
  if (seen.file !== f) Object.assign(seen, { file: f, size: 0, ids: new Set<string>() })
  for (const m of readLog(dir, seen.size)) seen.ids.add(m.id)
  return seen.ids
}

let running: Promise<{ added: number }> | null = null

export function scanMessages(dir: string, repo: string): Promise<{ added: number; busy?: boolean }> {
  if (running) return running
  mkdirSync(historyDir(dir), { recursive: true })
  if (!lock(dir)) return Promise.resolve({ added: 0, busy: true })
  running = (async () => {
    try {
      const root = projectsDir()
      const files: string[] = []
      for (const d of safeList(root)) for (const f of safeList(join(root, d))) if (f.endsWith('.jsonl')) files.push(join(root, d, f))
      const who = new Directory(dir, repo, files)
      const cursors = readCursors(dir)
      const ids = seenIds(dir)
      let added = 0
      const keep = (ms: LoggedMessage[]) => {
        const fresh = ms.filter((m) => !ids.has(m.id))
        if (!fresh.length) return
        fresh.sort((a, b) => a.at.localeCompare(b.at))
        appendFileSync(messageLogFile(dir), fresh.map((m) => `${JSON.stringify(m)}\n`).join(''))
        for (const m of fresh) ids.add(m.id)
        added += fresh.length
      }
      const inbox = messagesFile(dir)
      for (const path of [inbox, ...files]) {
        let size: number
        try {
          size = statSync(path).size
        } catch {
          continue
        }
        let cur = cursors[path]
        if (!cur || size < cur.offset) cur = { size: 0, offset: 0, users: false }
        if (size === cur.size) continue
        const found: LoggedMessage[] = []
        const to = basename(path, '.jsonl')
        try {
          if (path === inbox)
            await readNew(path, cur, [Buffer.from('"to":"you"'), Buffer.from(`"from":"${SCRIPT}`)], (line) => {
              try {
                const m = fromInbox(JSON.parse(line) as InboxMessage, who, path)
                if (m) found.push(m)
              } catch {
              }
            })
          else
            await readNew(path, cur, NEEDLES, (line, c) => {
              if (!line.includes('"type":"user"')) return
              found.push(...fromRecord(line, who.full(to), !c.users, who, path))
              c.users = true
            })
        } catch {
          continue
        }
        keep(found)
        cursors[path] = cur
        writeCursors(dir, cursors)
      }
      return { added }
    } finally {
      try {
        unlinkSync(lockFile(dir))
      } catch {
      }
      running = null
    }
  })()
  return running
}

function safeList(d: string): string[] {
  try {
    return readdirSync(d)
  } catch {
    return []
  }
}

const parsed = { file: '', ino: -1, end: 0, msgs: [] as LoggedMessage[] }

function readLog(dir: string, from = 0): LoggedMessage[] {
  const f = messageLogFile(dir)
  if (from === 0) {
    let st: { ino: number; size: number }
    try {
      st = statSync(f)
    } catch {
      return []
    }
    if (parsed.file !== f || parsed.ino !== st.ino || st.size < parsed.end) Object.assign(parsed, { file: f, ino: st.ino, end: 0, msgs: [] })
    if (st.size > parsed.end) {
      const fd = openSync(f, 'r')
      let tail: Buffer
      try {
        tail = Buffer.alloc(st.size - parsed.end)
        tail = tail.subarray(0, readSync(fd, tail, 0, tail.length, parsed.end))
      } finally {
        closeSync(fd)
      }
      const cut = tail.lastIndexOf(10) + 1
      for (const line of tail.subarray(0, cut).toString('utf8').split('\n')) {
        if (!line) continue
        try {
          parsed.msgs.push(JSON.parse(line) as LoggedMessage)
        } catch {
        }
      }
      parsed.end += cut
    }
    if (f === seen.file) seen.size = parsed.end
    return parsed.msgs.slice()
  }
  let buf: Buffer
  try {
    buf = readFileSync(f)
  } catch {
    return []
  }
  const end = buf.lastIndexOf(10) + 1
  if (f === seen.file) seen.size = end
  const out: LoggedMessage[] = []
  for (const line of buf.subarray(Math.min(from, end), end).toString('utf8').split('\n')) {
    if (!line) continue
    try {
      out.push(JSON.parse(line) as LoggedMessage)
    } catch {
    }
  }
  return out
}

export interface MessageQuery {
  query?: string
  agent?: string | string[]
  chat?: string
  from?: string
  to?: string
  kind?: string
  since?: string
  until?: string
  limit?: number
  chars?: number
  id?: string
  stale?: boolean
}

const REGEX_CHARS = /[\\^$.|?*+()[\]{}]/

function matcher(q: string): (s: string) => boolean {
  if (REGEX_CHARS.test(q))
    try {
      const re = new RegExp(q, 'i')
      return (s) => re.test(s)
    } catch {
    }
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  return (s) => {
    const l = s.toLowerCase()
    return words.every((w) => l.includes(w))
  }
}

const isAgent = (ref: string, id: string, name: string | null) => {
  const r = ref.trim().toLowerCase()
  if (!r) return false
  if (r === 'owner' || r === 'you' || r === 'user') return id === 'you'
  return (name ?? '').toLowerCase() === r || (r.length >= 6 && id.toLowerCase().startsWith(r))
}

function dateBound(s: string | undefined, end: boolean): number | null {
  if (!s?.trim()) return null
  const t = s.trim()
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(t) ? `${t}T${end ? '23:59:59.999' : '00:00:00'}` : t)
  if (Number.isNaN(ms)) throw new Error(`Not a date: ${s} (use 2026-11-13 or 2026-11-13T14:00)`)
  return ms
}

const label = (id: string, name: string | null) => (id === 'you' ? 'Owner' : `${name ?? 'a chat'} (${id.slice(0, 8)})`)

export async function searchMessages(dir: string, repo: string, q: MessageQuery): Promise<unknown> {
  const fresh = scanMessages(dir, repo)
  const known = q.stale ? readLog(dir) : null
  if (known?.length) void fresh.catch(() => undefined)
  const scan = known?.length ? { added: 0 } : await fresh
  const all = known?.length ? known : readLog(dir)
  const indexing = scan.busy && !all.length
  if (q.id) {
    const m = all.find((x) => x.id === q.id)
    if (!m) throw new Error(`No message ${q.id}`)
    return { ...shown(m, Infinity) }
  }
  const agents = (Array.isArray(q.agent) ? q.agent : q.agent ? String(q.agent).split(/\s*,\s*|\s+and\s+/i) : []).map(String).filter((s) => s.trim())
  const since = dateBound(q.since, false)
  const until = dateBound(q.until, true)
  const text = q.query?.trim() ? matcher(q.query.trim()) : null
  const chat = q.chat?.trim().toLowerCase()
  const test = (m: LoggedMessage) => {
    const at = Date.parse(m.at)
    if (since !== null && at < since) return false
    if (until !== null && at > until) return false
    if (q.kind && !m.kind.startsWith(q.kind)) return false
    if (chat && !m.from.toLowerCase().startsWith(chat) && !m.to.toLowerCase().startsWith(chat)) return false
    if (q.from && !isAgent(q.from, m.from, m.fromName)) return false
    if (q.to && !isAgent(q.to, m.to, m.toName)) return false
    if (agents.length === 1 && !isAgent(agents[0], m.from, m.fromName) && !isAgent(agents[0], m.to, m.toName)) return false
    if (agents.length > 1 && !(agents.some((a) => isAgent(a, m.from, m.fromName)) && agents.some((a) => isAgent(a, m.to, m.toName)))) return false
    return !text || text(`${m.fromName ?? ''} ${m.toName ?? ''} ${m.text}`)
  }
  const hits = all.filter(test).sort((a, b) => b.at.localeCompare(a.at))
  const limit = Math.max(1, Math.min(100, Number(q.limit) || 20))
  const chars = Math.max(200, Math.min(20_000, Number(q.chars) || 1500))
  return {
    logged: all.length,
    matches: hits.length,
    ...(indexing ? { note: 'The log is being built for the first time (reading every transcript); search again in a minute.' } : {}),
    messages: hits.slice(0, limit).map((m) => shown(m, chars)),
    ...(hits.length > limit ? { more: `${hits.length - limit} older matches; narrow the search, or pass until or a higher limit.` } : {})
  }
}

function shown(m: LoggedMessage, chars: number) {
  const cut = m.text.length > chars
  const link = m.to === 'you' ? m.from : m.to
  return {
    id: m.id,
    at: m.at,
    kind: m.kind,
    from: label(m.from, m.fromName),
    to: label(m.to, m.toName),
    text: cut ? `${m.text.slice(0, chars)}… (${m.text.length - chars} more characters: search_messages with id "${m.id}")` : m.text,
    link: link.length >= 36 ? `#/session/claude-code/${link}` : null,
    src: m.src
  }
}

export const SEARCH_MESSAGES_TOOL = {
  name: 'search_messages',
  description:
    'Search every message chats sent each other (briefs, agent and Jarvis messages, task/chat updates, inbox items), newest first, with who, when, text (pass id for one in full) and chat link. scope "transcripts" searches the full text of every chat on the Mac and devbox instead (Owner’s own words too); read a hit with app_call sessions.read.',
  inputSchema: {
    type: 'object',
    properties: {
      scope: { type: 'string', enum: ['messages', 'transcripts'], description: 'messages (default): what chats sent each other. transcripts: the full text of every chat on the Mac and devbox (query, chat, since, until, limit and machine apply)' },
      machine: { type: 'string', description: 'With scope transcripts: only chats on this machine (mac or devbox)' },
      query: { type: 'string', description: 'Words that must all appear (in the text or the names), or a regular expression, case-insensitive, when it has regex characters' },
      agent: { type: 'array', items: { type: 'string' }, description: 'Agent names (as they were then: Anders, Jarvis, Harness, Owner) or chat ids. One: messages from or to it. Two or more: messages between them' },
      chat: { type: 'string', description: 'A chat id or its first 8 characters, on either side' },
      from: { type: 'string', description: 'The sender: a name or chat id' },
      to: { type: 'string', description: 'The recipient: a name or chat id' },
      kind: { type: 'string', description: 'start_task, send_to_task, message_agent, message_jarvis, send_to_orchestrator, send_to_chat, task_update, chat_update, relay (the Claude app’s coordinator, October), notify (a script’s notice to Jarvis, neurath-notify), or inbox (what reached Owner)' },
      since: { type: 'string', description: 'From this date or time on (2026-11-13, or 2026-11-13T14:00)' },
      until: { type: 'string', description: 'Up to this date (the whole day) or time' },
      limit: { type: 'number', description: 'How many to show, newest first (default 20, at most 100)' },
      chars: { type: 'number', description: 'How much of each message to show (default 1500 characters)' },
      id: { type: 'string', description: 'One message in full, by the id a search gave' }
    }
  }
}

export async function messageAsSent(dir: string, repo: string, from: string, text: string): Promise<{ text: string; to: string | null; kind: string; at: string } | null> {
  const said = text.trim()
  if (!from || !said) return null
  await scanMessages(dir, repo)
  const mine = readLog(dir).filter((m) => m.from.startsWith(from) || from.startsWith(m.from))
  const hit = mine.filter((m) => m.text.trim() === said).at(-1) ?? mine.filter((m) => m.text.includes(said)).at(-1)
  if (!hit) return null
  const cut = hit.src.lastIndexOf('#')
  const [path, key] = [hit.src.slice(0, cut), hit.src.slice(cut + 1)]
  if (hit.kind.startsWith('inbox_') || hit.kind === 'notify' || !key) return { text: hit.text, to: hit.toName, kind: hit.kind, at: hit.at }
  let buf: Buffer
  try {
    buf = readFileSync(path)
  } catch {
    return null
  }
  const at = buf.indexOf(`"uuid":"${key}"`)
  if (at < 0) return null
  const line = buf.subarray(buf.lastIndexOf(10, at) + 1, (buf.indexOf(10, at) + 1 || buf.length + 1) - 1).toString('utf8')
  let content: unknown
  try {
    content = JSON.parse(line).message?.content
  } catch {
    return null
  }
  const whole = typeof content === 'string' ? content : Array.isArray(content) ? ((content.find((b) => b && b.type === 'text') as { text?: string } | undefined)?.text ?? '') : ''
  const tag = [...whole.matchAll(TAG_RE)].find((m) => bodyOf(m[3]) === hit.text)
  return { text: tag ? tag[0].replace(/^\n/, '') : whole, to: hit.toName, kind: hit.kind, at: hit.at }
}
