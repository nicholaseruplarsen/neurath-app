export interface KbMeta {
  title: string
  summary: string
  date: string | null
  tags: string[]
  author: string | null
  source: string | null
  order: number | null
  kind: string | null
  verdict: FindingVerdict | null
}

export type FindingVerdict = 'confirmed' | 'refuted' | 'open'

export interface KbPostInfo extends KbMeta {
  id: string
  parent: string | null
  updated: string | null
  updatedBy: string | null
  updatedChat: string | null
  createdAt: string | null
  createdBy: string | null
  createdChat: string | null
  createdRole: string | null
  updatedRole: string | null
  edits: number
  words: number
  comments?: number
  commentsAt?: number | null
}

export interface KbStamp {
  at: string
  by: string
  chat: string | null
  firstAt: string
  firstBy: string
  firstChat: string | null
  edits: number
}

export const KB_CHAT_TRAILER = 'Neurath-Chat'

export const bylineNames = (p: KbPostInfo): (string | null)[] => [p.author, p.createdBy, p.updatedBy]

export const shownSummary = (p: KbPostInfo): string => splitSummary(p.summary, bylineNames(p)).summary

export function splitSummary(summary: string, names: (string | null | undefined)[]): { summary: string; date: string | null } {
  const m = /^(\d{4}-\d{2}-\d{2}),\s*([^.,]{1,60})\.\s*/.exec(summary)
  const known = names.filter((n): n is string => !!n).map((n) => n.trim().toLowerCase())
  if (!m || !known.includes(m[2].trim().toLowerCase())) return { summary, date: null }
  return { summary: summary.slice(m[0].length), date: m[1] }
}

export interface KbIndex {
  root: string
  posts: KbPostInfo[]
  error: string | null
}

export interface KbPost extends KbPostInfo {
  body: string
  raw: string
}

export interface KbHit {
  id: string
  title: string
  field: 'id' | 'title' | 'summary' | 'body'
  snippet: string
  score: number
}

export interface KbCommit {
  sha: string
  at: string
  author: string
  reason: string
  chat: string | null
  posts: string[]
}

export interface KbWriteResult {
  id: string
  sha: string | null
  changed: boolean
}
