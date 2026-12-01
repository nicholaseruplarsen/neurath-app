import { randomUUID } from 'node:crypto'
import { anchorIn, CONTEXT_CHARS, MAX_COMMENT, MAX_QUOTE, type KbAnchor, type KbComment, type KbCommentEntry, type KbCommentKind, type KbRecipient } from '../shared/kb-comments'
import { checkId, type Notes } from './kb'

const DIR = 'comments'
const CHAT = /^[A-Za-z0-9][\w-]{5,79}$/

const now = () => new Date().toISOString()
const newId = () => randomUUID().slice(0, 8)
const cleanChat = (c: unknown): string | null => (typeof c === 'string' && CHAT.test(c.trim()) ? c.trim() : null)
const who = (by: unknown): string => String(by ?? '').replace(/[\n<>]/g, ' ').trim().slice(0, 80) || 'Unknown'

function cleanText(text: unknown, need: boolean): string {
  const t = String(text ?? '').trim()
  if (need && !t) throw new Error('Write the comment first: it can’t be empty')
  if (t.length > MAX_COMMENT) throw new Error(`A comment is at most ${MAX_COMMENT} characters`)
  return t
}

function cleanAnchor(a: unknown): KbAnchor {
  const o = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>
  const quote = String(o.quote ?? '').replace(/\s+/g, ' ').trim()
  if (!quote) throw new Error('Select the text to comment on: the quote is empty')
  if (quote.length > MAX_QUOTE) throw new Error(`Select less: a quote is at most ${MAX_QUOTE} characters`)
  const side = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').slice(-CONTEXT_CHARS * 2)
  return { quote, prefix: side(o.prefix).slice(-CONTEXT_CHARS), suffix: String(o.suffix ?? '').replace(/\s+/g, ' ').slice(0, CONTEXT_CHARS) }
}

const entry = (e: Partial<KbCommentEntry>): KbCommentEntry => ({ id: String(e.id ?? newId()), by: e.by ?? 'Unknown', chat: e.chat ?? null, at: e.at ?? now(), text: e.text ?? '', edited: e.edited ?? null })

function parse(text: string | null, post: string): KbComment[] {
  if (!text) return []
  try {
    const got = JSON.parse(text) as { comments?: Partial<KbComment>[] }
    return (got.comments ?? []).filter((c) => c && c.anchor && c.id).map((c) => ({
      ...entry(c),
      post,
      kind: c.kind === 'highlight' ? 'highlight' : 'comment',
      anchor: cleanAnchor(c.anchor),
      replies: (c.replies ?? []).map(entry),
      to: (c.to ?? []).map((r) => ({ chat: String(r.chat ?? ''), name: String(r.name ?? r.chat ?? ''), sentAt: r.sentAt ?? null, error: r.error ?? null })),
      resolved: c.resolved ?? null,
      deleted: c.deleted ?? null
    }))
  } catch {
    return []
  }
}

const dump = (list: KbComment[]): string => `${JSON.stringify({ comments: list.map(({ post: _p, ...c }) => c) }, null, 2)}\n`

export interface AddComment {
  post: unknown
  anchor?: unknown
  quote?: unknown
  text?: unknown
  kind?: unknown
  by: unknown
  chat?: unknown
  to?: KbRecipient[]
}

export class KbComments {
  constructor(private notes: Notes) {}

  private rel(post: string): string {
    return `${DIR}/${post}.json`
  }

  private change<T>(post: string, by: string, why: string, f: (list: KbComment[]) => T): Promise<T> {
    return this.notes.updateFile(this.rel(post), by, why, (old) => {
      const list = parse(old, post)
      const out = f(list)
      return { text: dump(list), out }
    })
  }

  private find(list: KbComment[], id: unknown): KbComment {
    const c = list.find((x) => x.id === String(id ?? ''))
    if (!c) throw new Error(`No comment ${String(id)} on this post; kb.comments lists them`)
    return c
  }

  private parsed = new Map<string, { mtimeMs: number; size: number; list: KbComment[] }>()

  private async load(id: string): Promise<{ list: KbComment[]; at: number | null }> {
    const rel = this.rel(id)
    const s = await this.notes.statFile(rel)
    if (!s) return this.parsed.delete(id), { list: [], at: null }
    const had = this.parsed.get(id)
    if (had && had.mtimeMs === s.mtimeMs && had.size === s.size) return { list: had.list, at: s.mtimeMs }
    const list = parse(await this.notes.readFile(rel), id)
    this.parsed.set(id, { ...s, list })
    return { list, at: s.mtimeMs }
  }

  private async ids(): Promise<string[]> {
    return (await this.notes.listFiles(DIR)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
  }

  async counts(): Promise<Map<string, { n: number; at: number | null }>> {
    const out = new Map<string, { n: number; at: number | null }>()
    for (const id of await this.ids()) {
      const { list, at } = await this.load(id)
      out.set(id, { n: list.filter((c) => !c.deleted).length, at })
    }
    return out
  }

  async list(post?: unknown, opts: { deleted?: boolean } = {}): Promise<KbComment[]> {
    const ids = post ? [checkId(post)] : await this.ids()
    const out: KbComment[] = []
    for (const id of ids) {
      for (const c of (await this.load(id)).list) if (opts.deleted || !c.deleted) out.push(structuredClone(c))
    }
    return out
  }

  async add(a: AddComment): Promise<KbComment> {
    const post = checkId(a.post)
    const kind: KbCommentKind = a.kind === 'highlight' ? 'highlight' : 'comment'
    const text = cleanText(a.text, kind === 'comment')
    let anchor: KbAnchor
    if (a.anchor) anchor = cleanAnchor(a.anchor)
    else {
      const body = (await this.notes.read(post)).body
      const found = anchorIn(body, String(a.quote ?? ''))
      if (!found) throw new Error(`That text isn’t in ${post}: quote a passage exactly as the post has it (kb_read shows it), a few words to a sentence or two`)
      anchor = found
    }
    const by = who(a.by)
    const c: KbComment = { ...entry({ by, chat: cleanChat(a.chat), text }), post, kind, anchor, replies: [], to: a.to ?? [], resolved: null, deleted: null }
    const short = anchor.quote.length > 60 ? `${anchor.quote.slice(0, 57)}…` : anchor.quote
    await this.change(post, by, `${kind === 'highlight' ? 'Highlight' : 'Comment on'} “${short}” in ${post}`, (list) => list.push(c))
    return c
  }

  reply(post: unknown, id: unknown, text: unknown, by: unknown, chat?: unknown): Promise<{ comment: KbComment; reply: KbCommentEntry }> {
    const key = checkId(post)
    const t = cleanText(text, true)
    const name = who(by)
    return this.change(key, name, `Reply to comment ${String(id)} in ${key}`, (list) => {
      const c = this.find(list, id)
      if (c.deleted) throw new Error('That comment was deleted')
      const reply = entry({ by: name, chat: cleanChat(chat), text: t })
      c.replies.push(reply)
      if (c.kind === 'highlight') c.kind = 'comment'
      return { comment: c, reply }
    })
  }

  resolve(post: unknown, id: unknown, resolved: unknown, by: unknown): Promise<KbComment> {
    const key = checkId(post)
    const name = who(by)
    const on = resolved !== false
    return this.change(key, name, `${on ? 'Resolve' : 'Reopen'} comment ${String(id)} in ${key}`, (list) => {
      const c = this.find(list, id)
      c.resolved = on ? { at: now(), by: name } : null
      return c
    })
  }

  edit(post: unknown, id: unknown, reply: unknown, text: unknown, by: unknown): Promise<KbComment> {
    const key = checkId(post)
    const name = who(by)
    return this.change(key, name, `Edit comment ${String(id)} in ${key}`, (list) => {
      const c = this.find(list, id)
      const target = reply ? c.replies.find((r) => r.id === String(reply)) : c
      if (!target) throw new Error(`No reply ${String(reply)} in that thread`)
      if (target.by !== name) throw new Error(`Only ${target.by} can edit what ${target.by} wrote`)
      target.text = cleanText(text, target !== c || c.kind === 'comment')
      target.edited = now()
      return c
    })
  }

  remove(post: unknown, id: unknown, by: unknown, reply?: unknown): Promise<KbComment> {
    const key = checkId(post)
    const name = who(by)
    return this.change(key, name, `Delete ${reply ? 'a reply in ' : ''}comment ${String(id)} in ${key}`, (list) => {
      const c = this.find(list, id)
      if (reply) c.replies = c.replies.filter((r) => r.id !== String(reply))
      else c.deleted = { at: now(), by: name }
      return c
    })
  }

  restore(post: unknown, id: unknown, by: unknown, reply?: unknown): Promise<KbComment> {
    const key = checkId(post)
    const name = who(by)
    return this.change(key, name, `Restore comment ${String(id)} in ${key}`, (list) => {
      const c = this.find(list, id)
      if (reply && typeof reply === 'object') {
        const r = entry(reply as Partial<KbCommentEntry>)
        if (!c.replies.some((x) => x.id === r.id)) c.replies = [...c.replies, r].sort((a, b) => a.at.localeCompare(b.at))
      } else c.deleted = null
      return c
    })
  }

  addRecipients(post: unknown, id: unknown, to: KbRecipient[], by: unknown): Promise<KbComment> {
    const key = checkId(post)
    return this.change(key, who(by), `Send comment ${String(id)} in ${key} to ${to.map((r) => r.name).join(', ')}`, (list) => {
      const c = this.find(list, id)
      for (const r of to) {
        const i = c.to.findIndex((x) => x.chat === r.chat)
        if (i >= 0) c.to[i] = r
        else c.to.push(r)
      }
      return c
    })
  }
}

const quoteBlock = (s: string) => s.split('\n').map((l) => `> ${l}`).join('\n')

export function commentMessage(c: KbComment, title: string, latest?: KbCommentEntry): string {
  const lines = [
    `<notes-comment post="${c.post}" comment="${c.id}">`,
    latest
      ? `${latest.by} replied in a comment thread on the post “${title}” (kb id ${c.post}) on the Notes screen.`
      : `${c.by} commented on the post “${title}” (kb id ${c.post}) on the Notes screen, and sent the comment to you.`,
    '',
    'On this passage:',
    quoteBlock(c.anchor.quote),
    '',
    `${c.by}: ${c.text}`,
    ...c.replies.slice(-6).map((r) => `${r.by}: ${r.text}`),
    '',
    `Answer in the thread with kb_comment_reply (post "${c.post}", comment "${c.id}"): it shows beside the passage in his margin, and your turn's last text reaches no one. Read the post (kb_read) first if you need more than the passage. If the comment shows the post is wrong, fix it with kb_write and say so in your reply. This is a discussion of the post, not a go-ahead for reserved items.`,
    '</notes-comment>'
  ]
  return lines.join('\n')
}
