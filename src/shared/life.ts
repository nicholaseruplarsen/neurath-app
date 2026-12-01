export interface LifeMedia {
  type: 'photo' | 'video' | 'animated_gif'
  url: string
  preview?: string
  alt?: string
}

export interface LifeCard {
  url: string
  title: string
  domain?: string
  description?: string
  image?: string
  large?: boolean
}

export interface LifeAuthorLook {
  avatar?: string
  verified?: 'blue' | 'business' | 'government'
}

export interface LifeQuoted extends LifeAuthorLook {
  id: string
  url: string
  author: string | null
  authorName: string | null
  text: string
  at: string | null
  media?: LifeMedia[]
  card?: LifeCard
}

export interface LifeItem extends LifeAuthorLook {
  uid: string
  source: string
  id: string
  url: string
  author: string | null
  authorName: string | null
  text: string
  at: string | null
  media: LifeMedia[]
  quoted: LifeQuoted | null
  card?: LifeCard
  stats?: { likes?: number; reposts?: number; replies?: number; views?: number }
  feeds: { feed: string; seen: string }[]
  full: boolean
}

export interface LifeHit extends LifeItem {
  snippet: string
  match: 'words' | 'meaning'
}

export interface LifeQuery {
  query: string
  feed?: string
  author?: string
  since?: string
  until?: string
  limit?: number
  mode?: 'auto' | 'words' | 'meaning'
  sort?: 'recent' | 'relevant'
}

export interface LifeSource {
  feed: string
  label: string
  count: number
  full: number
  lastRun: string | null
  lastOk: string | null
  lastAdded: number | null
  error: string | null
  running: boolean
}

export interface LifeView {
  sources: LifeSource[]
  total: number
  oldest: string | null
  db: string
  x: { browser: string | null; profile: boolean; signedIn: boolean | null; signInOpen: boolean; handle: string | null; everyMin: number; nextRun: string | null; archive: { path: string; at: string; likes: number } | null }
}

export const LIFE_FEEDS: { feed: string; label: string }[] = [
  { feed: 'x.likes', label: 'X likes' },
  { feed: 'x.bookmarks', label: 'X bookmarks' }
]

export const LIFE_NEXT: { group: 'people' | 'work' | 'saved'; label: string; from: string }[] = [
  { group: 'work', label: 'Claude Code', from: 'the transcripts Chats on this machine already reads' },
  { group: 'work', label: 'Codex', from: 'the transcripts Chats on this machine already reads' },
  { group: 'saved', label: 'X posts', from: 'the archive’s tweets.js and the profile page' },
  { group: 'saved', label: 'Notes', from: 'Apple Notes’ local store' },
  { group: 'saved', label: 'Browsing', from: 'the browser’s local history' }
]

export const feedLabel = (feed: string): string => LIFE_FEEDS.find((f) => f.feed === feed)?.label ?? feed

export function lifeItemBlock(item: LifeItem): string {
  const who = item.author ? `@${item.author}${item.authorName ? ` (${item.authorName})` : ''}` : 'unknown author'
  const date = item.at ? item.at.slice(0, 10) : 'no date'
  const feeds = item.feeds.map((f) => feedLabel(f.feed).replace(/^X /, '')).join(', ')
  const lines = [`<life-item source="${item.source}" id="${item.id}" url="${item.url}"${feeds ? ` saved="${feeds}"` : ''}>`, `${who} · ${date}`, item.text]
  if (item.quoted) lines.push(`> quoting @${item.quoted.author ?? '?'} (${item.quoted.url}): ${item.quoted.text.replace(/\n+/g, ' ')}`)
  if (item.media.length) lines.push(`media: ${item.media.map((m) => `${m.type} ${m.url}`).join(' · ')}`)
  lines.push('</life-item>')
  return lines.join('\n')
}
