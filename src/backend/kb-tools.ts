import { backendCall } from './control'
import type { KbCommit, KbHit, KbIndex, KbPost } from '../shared/kb'
import type { KbComment } from '../shared/kb-comments'

const ID = { type: 'string', description: 'A post id: its folder under posts/, e.g. venture (a project’s main post) or venture/r2-pipeline (a deeper post)' }

export const KB_TOOLS = [
  {
    name: 'kb_list',
    description: 'List the knowledge base’s posts (the Notes screen): id, title, summary, parent, when and by whom each was last changed. Top-level posts are each project’s or research direction’s main post; deeper posts sit under them.',
    inputSchema: { type: 'object', properties: { prefix: { type: 'string', description: 'Only posts under this id (e.g. seer)' } } }
  },
  {
    name: 'kb_read',
    description: 'Read one post whole (frontmatter and markdown) with the ids of its deeper posts. Read a project’s main post first to catch up on it.',
    inputSchema: { type: 'object', properties: { id: ID }, required: ['id'] }
  },
  {
    name: 'kb_search',
    description: 'Search every post’s title, summary and text: words that must all appear, or /a regex/. Best first, with a snippet.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }
  },
  {
    name: 'kb_write',
    description: `Write a post whole (replaces the file: read it first, keep what holds). One commit by you, reason as message; restorable from History. Frontmatter (title, summary, order), markdown with $math$, fenced blocks:
\`\`\`chart  x:, y: column or [columns], kind: line|bar|scatter|heatmap (heatmap: x:, y: category columns, z: value column), series:, marks: [x, ...] (dashed vertical markers, e.g. switches), hline: y, dashed: [series labels], title:, caption:, low:/high: bound columns (error bars or band), data: data/<file>.csv|json|jsonl (kb_write_data) or call: <read method> + path:, or rows: [...]
\`\`\`plot   params: {"p": [min,max,value]}, x: [lo,hi], y: <expr> or curves: [{"label","y"}], show:
\`\`\`steps  (steps split by ---)  \`\`\`more  (title: then folded markdown)  \`\`\`post/posts  (ids, or <id>/*)  \`\`\`html  (height:, sandboxed; last resort)
Link with [text](post:<id>). Cite sources; never invent numbers.`,
    inputSchema: { type: 'object', properties: { id: ID, content: { type: 'string', description: 'The whole post: frontmatter and markdown' }, reason: { type: 'string', description: 'Why, one line: the milestone or correction (e.g. "Seer run 14 landed: AUC 0.71, PR #312")' } }, required: ['id', 'content', 'reason'] }
  },
  {
    name: 'kb_write_data',
    description: 'Write a data snapshot (CSV, JSON, JSONL or TSV) under the knowledge base’s data/ for ```chart blocks to plot, e.g. an experiment ledger’s rows. A commit, like kb_write.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'data/<name>.csv (or .json, .jsonl, .tsv)' }, content: { type: 'string' }, reason: { type: 'string' } }, required: ['path', 'content', 'reason'] }
  },
  {
    name: 'kb_comments',
    description: 'Comment threads and highlights on posts (Owner’s margin comments on the Notes screen, like Word’s): each with its id, the quoted passage, who wrote it, the replies, who it was sent to, and whether it is resolved. One post’s, or every post’s when post is left out.',
    inputSchema: { type: 'object', properties: { post: ID, open: { type: 'boolean', description: 'Only unresolved threads (default true)' }, mine: { type: 'boolean', description: 'Only threads sent to you' } } }
  },
  {
    name: 'kb_comment',
    description: 'Start a comment thread on a passage of a post: it shows in the margin beside that passage. quote is the passage exactly as the post has it (a few words to a sentence or two). to (agent names or chat ids, e.g. "Scholar") sends them the passage and your comment; their kb_comment_reply lands in the thread.',
    inputSchema: { type: 'object', properties: { post: ID, quote: { type: 'string' }, text: { type: 'string' }, to: { type: 'array', items: { type: 'string' } } }, required: ['post', 'quote', 'text'] }
  },
  {
    name: 'kb_comment_reply',
    description: 'Reply in a comment thread on a post (a <notes-comment> you were sent names the post and comment ids). Your reply shows in the thread in Owner’s margin; this, not your turn’s last text, is how you answer a comment.',
    inputSchema: { type: 'object', properties: { post: ID, comment: { type: 'string', description: 'The thread’s comment id' }, text: { type: 'string' } }, required: ['post', 'comment', 'text'] }
  },
  {
    name: 'kb_comment_resolve',
    description: 'Mark a comment thread resolved (it folds away in the margin; still listed with open: false), or reopen it with resolved: false. Resolve only when the thread’s point is settled, e.g. you fixed the post as asked.',
    inputSchema: { type: 'object', properties: { post: ID, comment: { type: 'string' }, resolved: { type: 'boolean' } }, required: ['post', 'comment'] }
  },
  {
    name: 'kb_history',
    description: 'The commits behind a post (and its deeper posts), newest first: who changed it, when and why; or every commit when id is left out.',
    inputSchema: { type: 'object', properties: { id: ID, limit: { type: 'number' } } }
  }
]

export const KB_PROMPT = `The knowledge base (Notes screen, kb_* tools) has a main post per project and research direction, deeper posts under it. kb_read a project's main post before working on one you don't know. When your work lands a milestone (a merged PR changing how something works, a result, a checked prediction, a decision), kb_write the post it belongs in: change what differs, keep the rest, give the reason. Real numbers with sources only.`

export async function callKbTool(name: string, a: Record<string, unknown>, author: string, chat?: string): Promise<unknown> {
  if (!name.startsWith('kb_')) return undefined
  if (name === 'kb_list') {
    const idx = (await backendCall('kb.list', [])) as KbIndex | null
    if (!idx) throw new Error('The knowledge base isn’t available (demo mode)')
    if (idx.error) throw new Error(`The knowledge base can’t be read: ${idx.error}`)
    const prefix = typeof a.prefix === 'string' ? a.prefix.replace(/\/+$/, '') : ''
    return idx.posts
      .filter((p) => !prefix || p.id === prefix || p.id.startsWith(`${prefix}/`))
      .map((p) => ({ id: p.id, title: p.title, summary: p.summary.slice(0, 200), parent: p.parent, updated: p.updated, by: p.updatedBy, words: p.words }))
  }
  if (name === 'kb_read') {
    const post = (await backendCall('kb.read', [a.id])) as KbPost
    const idx = (await backendCall('kb.list', [])) as KbIndex | null
    const children = (idx?.posts ?? []).filter((p) => p.parent === post.id).map((p) => ({ id: p.id, title: p.title, summary: p.summary.slice(0, 160) }))
    return { id: post.id, parent: post.parent, updated: post.updated, by: post.updatedBy, content: post.raw, children }
  }
  if (name === 'kb_search') return ((await backendCall('kb.search', [a.query, 30])) as KbHit[]).map(({ score: _s, ...h }) => h)
  if (name === 'kb_write') return backendCall('kb.write', [a.id, a.content, author, a.reason, chat])
  if (name === 'kb_write_data') return backendCall('kb.writeData', [a.path, a.content, author, a.reason])
  if (name === 'kb_comments') {
    const all = (await backendCall('kb.comments', [a.post ?? ''])) as KbComment[]
    return all
      .filter((c) => (a.open === false ? true : !c.resolved) && (!a.mine || (!!chat && c.to.some((r) => r.chat === chat))))
      .map((c) => ({
        post: c.post,
        comment: c.id,
        kind: c.kind,
        quote: c.anchor.quote,
        by: c.by,
        at: c.at,
        text: c.text,
        replies: c.replies.map((r) => ({ by: r.by, at: r.at, text: r.text })),
        sentTo: c.to.filter((r) => r.sentAt).map((r) => r.name),
        resolved: !!c.resolved
      }))
  }
  if (name === 'kb_comment') {
    const c = (await backendCall('kb.comment', [a.post, String(a.quote ?? ''), a.text, 'comment', author, chat ?? null, Array.isArray(a.to) ? a.to : []])) as KbComment
    return { post: c.post, comment: c.id, quote: c.anchor.quote, sentTo: c.to.map((r) => (r.error ? `${r.name} (not sent: ${r.error})` : r.name)) }
  }
  if (name === 'kb_comment_reply') {
    const c = (await backendCall('kb.commentReply', [a.post, a.comment, a.text, author, chat ?? null, []])) as KbComment
    return { post: c.post, comment: c.id, replies: c.replies.length, note: 'It shows in the thread beside the passage.' }
  }
  if (name === 'kb_comment_resolve') {
    const c = (await backendCall('kb.commentResolve', [a.post, a.comment, a.resolved !== false, author])) as KbComment
    return { post: c.post, comment: c.id, resolved: !!c.resolved }
  }
  if (name === 'kb_history') return ((await backendCall('kb.history', [a.id ?? '', Number(a.limit) || 30])) as KbCommit[]).map((c) => ({ ...c, sha: c.sha.slice(0, 10) }))
  throw new Error(`Unknown tool ${name}`)
}
