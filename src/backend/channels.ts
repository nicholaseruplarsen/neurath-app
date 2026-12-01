import { readFile, stat } from 'node:fs/promises'
import type { ChannelMessage, ChannelPull, ChannelThread, ChannelView, ThreadView } from '../shared/channels'
import type { PullsResult } from './github'
import type { ClaudeProject } from '../shared/projects'
import type { Attachment, AttachmentRef } from '../shared/attachments'
import { CloudError, type CloudSessions } from './sessions/cloud'

const PAGE = 200
const MAX_PAGES = 10
const API_PAUSE_MS = 60_000

const MISSING = 'This project isn’t in the Claude app’s list.'

export class Channels {
  private refused = new Map<string, { at: number; reason: string }>()
  private parsed = new Map<string, { key: string; messages: ChannelMessage[] }>()

  constructor(
    private cloud: CloudSessions,
    private member: (id: string) => Promise<{ me: string | null } | null>,
    private project: (id: string) => Promise<ClaudeProject | null>,
    private store: { resolve(ref: AttachmentRef): Attachment; bytes(id: string): Buffer | null } | null = null
  ) {}

  private uploaded = new Map<string, string>()

  async timeline(id: string): Promise<ChannelView> {
    const member = await this.member(id)
    if (!member) return { ok: false, reason: MISSING }
    try {
      const rows = await this.api(`${id}:timeline`, () => this.pages(`/v1/code/channels/${encodeURIComponent(id)}/timeline?limit=${PAGE}`))
      const messages = rowsToMessages(rows, member.me)
      return { ok: true, source: 'api', note: null, messages: topLevel(messages), threads: threadsOf(messages) }
    } catch (err) {
      const reason = why(err)
      const log = await this.fromLog(id)
      if (!log) return { ok: false, reason }
      return { ok: true, source: 'log', note: reason, messages: topLevel(log), threads: threadsOf(log) }
    }
  }

  async thread(id: string, root: string): Promise<ThreadView> {
    const member = await this.member(id)
    if (!member) return { ok: false, reason: MISSING }
    try {
      const rows = await this.api(`${id}:${root}`, () => this.pages(`/v1/code/channels/${encodeURIComponent(id)}/threads/${encodeURIComponent(root)}?limit=${PAGE}`))
      const messages = rowsToMessages(rows, member.me)
      return { ok: true, source: 'api', note: null, thread: messages.find((m) => m.id === root)?.thread ?? null, messages }
    } catch (err) {
      const reason = why(err)
      const log = await this.fromLog(id)
      if (!log) return { ok: false, reason }
      const messages = log.filter((m) => m.threadRoot === root)
      return { ok: true, source: 'log', note: reason, thread: messages.find((m) => m.id === root)?.thread ?? null, messages }
    }
  }

  async send(id: string, text: string, replyTo: string | null, clientId: string, attachments: AttachmentRef[] = []): Promise<{ id: string | null }> {
    const body = text.trim()
    if (!body && !attachments.length) throw new Error('There is nothing to send.')
    try {
      const files = await Promise.all(attachments.map((a) => this.upload(a)))
      const sent = await this.cloud.call(`/v1/code/channels/${encodeURIComponent(id)}/messages`, {
        method: 'POST',
        body: { body, client_message_id: clientId, ...(replyTo ? { reply_to_message_id: replyTo } : {}), ...(files.length ? { attachments: files } : {}) }
      })
      const sentId = sent?.message_id ?? sent?.id ?? sent?.message?.id
      return { id: typeof sentId === 'string' ? sentId : null }
    } catch (err) {
      throw new Error(why(err))
    }
  }

  private pictures = new Map<string, Promise<string | null>>()

  image(id: string, file: string, mime: string): Promise<string | null> {
    const key = `${id}:${file}`
    let got = this.pictures.get(key)
    if (!got) {
      got = this.cloud
        .call(`/v1/code/channels/${encodeURIComponent(id)}/attachments/${encodeURIComponent(file)}/content`)
        .then((r: any) => (r?.type === 'content' && typeof r.data === 'string' ? `data:${str(r.mime_type) ?? mime};base64,${r.data}` : null))
        .catch(() => {
          this.pictures.delete(key)
          return null
        })
      this.pictures.set(key, got)
    }
    return got
  }

  private async upload(ref: AttachmentRef): Promise<{ file_id: string; filename: string; mime_type: string; image_width?: number; image_height?: number }> {
    if (!this.store) throw new Error('Neurath can’t attach files here.')
    const a = this.store.resolve(ref)
    if (a.kind !== 'image') throw new Error(`${a.name} isn’t an image; a project message can carry images.`)
    let fileId = this.uploaded.get(a.id)
    if (!fileId) {
      const bytes = this.store.bytes(a.id)
      if (!bytes) throw new Error(`${a.name} is no longer in Neurath’s attachment store; attach it again.`)
      const form = new FormData()
      form.append('file', new Blob([new Uint8Array(bytes)], { type: a.mediaType }), a.name)
      const up = await this.cloud.call('/v1/files', { method: 'POST', form, beta: 'files-api-2025-04-14' })
      if (typeof up?.id !== 'string') throw new Error(`The Claude API didn’t take ${a.name}.`)
      fileId = up.id as string
      this.uploaded.set(a.id, fileId)
    }
    return { file_id: fileId, filename: a.name, mime_type: a.mediaType, ...(a.width && a.height ? { image_width: a.width, image_height: a.height } : {}) }
  }

  private async api<T>(key: string, read: () => Promise<T>): Promise<T> {
    const refused = this.refused.get(key)
    if (refused && Date.now() - refused.at < API_PAUSE_MS) throw new CloudError(refused.reason)
    try {
      const out = await read()
      this.refused.delete(key)
      return out
    } catch (err) {
      if (err instanceof CloudError) this.refused.set(key, { at: Date.now(), reason: why(err) })
      throw err
    }
  }

  private async pages(path: string): Promise<any[]> {
    const out: any[] = []
    let cursor: string | null = null
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await this.cloud.call(cursor ? `${path}&cursor=${encodeURIComponent(cursor)}` : path)
      out.push(...(Array.isArray(page?.data) ? page.data : []))
      const next = typeof page?.next_cursor === 'string' ? page.next_cursor : null
      if (!page?.has_more || !next || next === cursor) break
      cursor = next
    }
    return out
  }

  private async fromLog(id: string): Promise<ChannelMessage[] | null> {
    const project = await this.project(id)
    const logs = project?.sessions.filter((s) => s.cloud?.coordinator) ?? []
    if (!project || !logs.length) return null
    const status = new Map(project.sessions.flatMap((s) => (s.cloud ? [[s.id.replace(/^session_/, 'cse_'), s.cloud.status] as const] : [])))
    const sizes = await Promise.all(logs.map((s) => stat(s.path).then((st) => `${s.path}:${st.size}:${st.mtimeMs}`, () => s.path)))
    const key = JSON.stringify([sizes, project.me, [...status]])
    const cached = this.parsed.get(id)
    if (cached?.key === key) return cached.messages.map((m) => ({ ...m }))
    const texts = await Promise.all(logs.map((s) => readFile(s.path, 'utf8').catch(() => '')))
    const messages = messagesFromLog(texts.join('\n'), project.me, status)
    this.parsed.set(id, { key, messages })
    return messages.map((m) => ({ ...m }))
  }
}

function why(err: unknown): string {
  if (err instanceof CloudError) return err.message
  return `Couldn’t reach the Claude API: ${err instanceof Error ? err.message : String(err)}`
}

function rowsToMessages(rows: any[], me: string | null): ChannelMessage[] {
  const all = rows.flatMap((r) => fromApi(r, me) ?? [])
  const routes = all.flatMap((m) => ((m as Routed).routes ? [(m as Routed).routes!] : []))
  const messages = all.filter((m) => !(m as Routed).routes)
  const byId = new Map(messages.map((m) => [m.id, m]))
  for (const r of routes)
    for (const id of r.ids) {
      const m = byId.get(id)
      if (m && !m.routedTo?.includes(r.to)) m.routedTo = [...(m.routedTo ?? []), r.to]
    }
  return sortByTime(messages)
}

type Routed = ChannelMessage & { routes?: { to: string; ids: string[] } }

function sortByTime(messages: ChannelMessage[]): ChannelMessage[] {
  return messages.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
}

function topLevel(messages: ChannelMessage[]): ChannelMessage[] {
  return messages.filter((m) => !m.threadRoot || m.threadRoot === m.id)
}

function threadsOf(messages: ChannelMessage[]): ChannelThread[] {
  const threads = messages.flatMap((m) => (m.thread ? [m.thread] : []))
  return threads.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
}

function threadState(statuses: (string | null | undefined)[], resolved: boolean): ChannelThread['state'] {
  if (resolved) return 'resolved'
  const s = statuses.filter((x): x is string => typeof x === 'string').map((x) => x.toLowerCase())
  if (s.some((x) => /block|need|requires|input|review|fail|waiting/.test(x))) return 'waiting'
  if (s.some((x) => /work|run|active|busy/.test(x))) return 'working'
  return 'idle'
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

function noticeOf(body: string): any | null {
  if (!body.startsWith('{"kind"')) return null
  try {
    const v = JSON.parse(body)
    return v && typeof v === 'object' && typeof v.kind === 'string' ? v : null
  } catch {
    return null
  }
}

const home = (folder: string | null) => folder?.replace(/^\/(Users|home)\/[^/]+(?=\/|$)/, '~') ?? null

function sessionLine(n: any): string | null | undefined {
  if (n.kind === 'remote_control_session') {
    const folder = home(str(n.machine_folder))
    const device = str(n.machine_name)
    const place = folder ?? device ?? 'your folder'
    switch (n.phase) {
      case 'active':
        return folder ? `Working in folder ${folder}` : device ? `Working on ${device}` : 'Working in your folder'
      case 'start_failed':
        return `Couldn’t start in ${place}`
      case 'terminal':
        if (n.status === 'denied') return null
        return n.status === 'revoked' || n.status === 'terminated' ? `Disconnected from ${place}` : 'This request is closed'
      case 'proposed':
        return null
      default:
        return 'Remote Control update'
    }
  }
  if (n.kind === 'thread_session') {
    if (n.phase === 'joined' || n.phase === 'connected' || n.phase === 'online') return null
    return str(n.display?.label) ?? str(n.text)
  }
  return undefined
}

function fromApi(m: any, me: string | null): ChannelMessage | null {
  const id = str(m?.id)
  if (!id) return null
  const body = typeof m.body === 'string' ? m.body : ''
  const account = str(m.author_account_id)
  const from: ChannelMessage['from'] = account ? (account === me ? 'you' : 'member') : str(m.author_session_id) ? 'claude' : 'system'
  const root = str(m.thread_root_id)
  const out: ChannelMessage = {
    id,
    at: str(m.created_at) ?? '',
    from,
    author: str(m.author_name) ?? str(m.author?.display_name) ?? str(m.author?.name),
    body,
    notice: null,
    status: null,
    threadRoot: root,
    link: null,
    thread: null
  }
  const files: string[] = []
  const images: NonNullable<ChannelMessage['images']> = []
  for (const a of Array.isArray(m.attachments) ? m.attachments : []) {
    const name = str(a?.filename) ?? str(a?.file_name)
    const file = str(a?.file_id)
    const mime = str(a?.mime_type) ?? ''
    if (file && mime.startsWith('image/')) images.push({ id: file, name: name ?? 'image', mime })
    else if (name) files.push(name)
  }
  if (files.length) out.files = files
  if (images.length) out.images = images
  const notice = noticeOf(body)
  if (notice) {
    out.body = ''
    if (notice.kind === 'message_routed') {
      const to = str(notice.thread_root_id)
      const ids: string[] = Array.isArray(notice.message_ids) ? notice.message_ids.filter((x: unknown) => typeof x === 'string') : []
      return to && ids.length ? { ...out, routes: { to, ids } } as ChannelMessage : null
    }
    if (notice.kind === 'activity') {
      const relayed: string[] = Array.isArray(notice.relay_message_ids) ? notice.relay_message_ids.filter((x: unknown) => typeof x === 'string') : []
      const text = str(notice.content)
      if (notice.direction !== 'received' || (!relayed.length && !text)) return null
      out.forwarded = { text: text ?? '', ids: relayed }
      return out
    }
    const session = sessionLine(notice)
    if (notice.kind === 'status') out.status = str(notice.text)
    else if (session !== undefined) {
      if (!session) return null
      out.notice = session
      out.divider = true
    } else out.notice = str(notice.display?.label) ?? str(notice.text) ?? str(notice.title)
    if (notice.kind === 'thread_started') {
      out.threadRoot = null
      out.link = str(notice.thread_root_id)
      if (out.link) out.notice ??= 'A thread started'
    }
    if (!out.status && !out.notice) return null
  }
  const sessions: any[] = Array.isArray(m.bound_sessions) ? m.bound_sessions : []
  const replies = typeof m.reply_count === 'number' ? m.reply_count : 0
  if (root === id && (replies > 0 || sessions.length || str(m.display_name)))
    out.thread = {
      id,
      title: str(m.display_name) ?? str(m.thread_title) ?? str(sessions.at(-1)?.title),
      replies,
      state: threadState(
        sessions.map((s) => s?.status_bucket ?? s?.status),
        m.thread_status === 'resolved' || Boolean(m.resolved_at)
      ),
      sessions: sessions.flatMap((s) => (str(s?.id) ? [s.id] : [])),
      updatedAt: str(m.last_reply_at) ?? str(m.updated_at) ?? out.at,
      ...pullsOf(m.attached_outputs)
    }
  return out
}

function pullsOf(outputs: unknown): { pulls?: ChannelPull[] } {
  const pulls: ChannelPull[] = []
  for (const o of Array.isArray(outputs) ? outputs : []) {
    const href = o?.kind === 'link' ? str(o.href) : null
    const m = href && /^https:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(href)
    if (!m || pulls.some((p) => p.repo === m[1] && p.number === Number(m[2]))) continue
    pulls.push({ url: `https://github.com/${m[1]}/pull/${m[2]}`, repo: m[1], number: Number(m[2]), state: null, branch: null })
  }
  return pulls.length ? { pulls } : {}
}

export function withPullStates<T extends { ok: boolean }>(view: T, read: PullsResult): T {
  if (!view.ok || !read.ok) return view
  const known = new Map(read.pulls.map((p) => [p.number, p]))
  const fill = (t: ChannelThread | null) => {
    for (const p of t?.pulls ?? []) {
      const got = p.repo.toLowerCase() === read.repo.toLowerCase() ? known.get(p.number) : undefined
      if (got) Object.assign(p, { state: got.state, branch: got.branch || null })
    }
  }
  const v = view as any
  fill(v.thread ?? null)
  for (const t of v.threads ?? []) fill(t)
  return view
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unescape = (s: string) => s.replace(/&(#\d+|#x[\da-f]+|\w+);/gi, (all, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e] ?? all)))
const attrs = (s: string): Record<string, string> => Object.fromEntries([...s.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], unescape(m[2])]))

function messagesFromLog(text: string, me: string | null, sessionStatus: Map<string, string | null> = new Map()): ChannelMessage[] {
  const byId = new Map<string, ChannelMessage>()
  const titles = new Map<string, string>()
  const bound = new Map<string, string[]>()
  const resolved = new Map<string, boolean>()
  const calls = new Map<string, { name: string; input: any }>()
  const routed = new Map<string, string[]>()
  const add = (m: ChannelMessage) => {
    if (!byId.has(m.id)) byId.set(m.id, m)
  }
  for (const line of text.split('\n')) {
    let row: any
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    const content = row?.message?.content
    const at = str(row?.timestamp) ?? ''
    if (row?.type === 'user' && typeof content === 'string' && content.includes('<wake')) {
      for (const m of content.matchAll(/<message\s([^>]*)>([\s\S]*?)<\/message>/g)) {
        const before = content.slice(0, m.index)
        const open = before.lastIndexOf('<thread ')
        const ts = open >= 0 && before.lastIndexOf('</thread>') < open ? (attrs(/<thread\s([^>]*)>/.exec(before.slice(open))?.[1] ?? '').ts ?? null) : null
        const a = attrs(m[1])
        const body = unescape(m[2].replace(/<attachment\b[^>]*>(<\/attachment>)?/g, '').trim())
        if (!a.id || !body || (a.from !== 'human' && a.from !== 'agent')) continue
        if (noticeOf(body)) continue
        add({
          id: a.id,
          at: a['sent-at'] ?? at,
          from: a.from === 'agent' ? 'claude' : a['author-id'] && a['author-id'] === me ? 'you' : me ? 'member' : 'you',
          author: a.from === 'human' ? (a.author ?? null) : null,
          body,
          notice: null,
          status: null,
          threadRoot: ts,
          link: null,
          thread: null
        })
      }
    }
    if (!Array.isArray(content)) continue
    for (const block of content) {
      if (block?.type === 'tool_use') calls.set(block.id, { name: String(block.name ?? ''), input: block.input ?? {} })
      if (block?.type !== 'tool_result') continue
      const call = calls.get(block.tool_use_id)
      if (!call) continue
      const raw = typeof block.content === 'string' ? block.content : Array.isArray(block.content) ? block.content.filter((c: any) => c?.type === 'text').map((c: any) => c.text).join('') : ''
      let result: any
      try {
        result = JSON.parse(raw)
      } catch {
        continue
      }
      const input = call.input
      const tool = call.name.replace(/^mcp__\w+?__/, '')
      if (tool === 'post_message' && str(input.text)) {
        const sent = str(result?.message_id) ?? str(result?.id)
        if (sent) add({ id: sent, at, from: 'claude', author: null, body: input.text, notice: null, status: null, threadRoot: str(input.thread_id) ?? str(input.reply_to_message_id), link: null, thread: null })
      }
      if (tool === 'start_thread_session' || tool === 'start_rc_session') {
        const root = str(result?.thread_id) ?? str(input.thread_id) ?? str(input.message_id)
        if (!root) continue
        if (str(input.title)) titles.set(root, input.title)
        if (str(result?.session_id)) bound.set(root, [...(bound.get(root) ?? []), result.session_id])
        const ack = str(result?.project_ack_message_id)
        if (ack && str(input.project_ack)) add({ id: ack, at, from: 'claude', author: null, body: input.project_ack, notice: null, status: null, threadRoot: null, link: root, thread: null })
      }
      if (tool === 'set_thread_resolved' && str(input.thread_id)) resolved.set(input.thread_id, input.resolved !== false)
      if (tool === 'message_thread' && str(input.thread_id) && Array.isArray(input.context_message_ids))
        for (const m of input.context_message_ids) if (typeof m === 'string') routed.set(m, [...new Set([...(routed.get(m) ?? []), input.thread_id])])
    }
  }
  const all = sortByTime([...byId.values()])
  for (const m of all) if (routed.has(m.id)) m.routedTo = routed.get(m.id)
  for (const m of all) {
    if (m.threadRoot !== m.id && !titles.has(m.id) && !all.some((r) => r.threadRoot === m.id && r.id !== m.id)) continue
    const replies = all.filter((r) => r.threadRoot === m.id && r.id !== m.id)
    const sessions = bound.get(m.id) ?? []
    m.threadRoot = m.id
    m.thread = {
      id: m.id,
      title: titles.get(m.id) ?? null,
      replies: replies.length,
      state: threadState(sessions.map((s) => sessionStatus.get(s)), resolved.get(m.id) ?? false),
      sessions,
      updatedAt: replies.at(-1)?.at ?? m.at
    }
  }
  return all
}
