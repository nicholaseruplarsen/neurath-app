import { createDecipheriv, pbkdf2Sync } from 'node:crypto'
import type { LifeCard, LifeMedia, LifeQuoted } from '../shared/life'

export interface SyncLock {
  pid: number
  at: number
}

export const SYNC_LOCK_STALE_MS = 90 * 60_000

export function parseSyncLock(text: string): SyncLock | null {
  try {
    const j = JSON.parse(text) as Partial<SyncLock>
    return typeof j.pid === 'number' && typeof j.at === 'number' ? { pid: j.pid, at: j.at } : null
  } catch {
    return null
  }
}

export const syncLockLive = (lock: SyncLock | null, now: number, alive: (pid: number) => boolean): boolean => !!lock && now - lock.at < SYNC_LOCK_STALE_MS && alive(lock.pid)

export function lingerAction(o: { syncBusy: boolean; headless: boolean; windows: number | null; looks: number; sinceSignInMs: number }): { kill: boolean; looks: number } {
  if (o.syncBusy) return { kill: false, looks: 0 }
  if (o.headless) return { kill: true, looks: 0 }
  if (o.sinceSignInMs < 30_000) return { kill: false, looks: 0 }
  const looks = o.windows === 0 ? o.looks + 1 : 0
  return looks >= 2 ? { kill: true, looks: 0 } : { kill: false, looks }
}

export interface XTweet {
  id: string
  url: string
  author: string | null
  authorName: string | null
  text: string
  at: string | null
  media: LifeMedia[]
  quoted: LifeQuoted | null
  card?: LifeCard
  avatar?: string
  verified?: 'blue' | 'business' | 'government'
  stats?: { likes?: number; reposts?: number; replies?: number; views?: number }
  full: boolean
}

const TWEPOCH = 1288834974657n

export function snowflakeDate(id: string): string | null {
  if (!/^\d{15,20}$/.test(id)) return null
  const ms = Number((BigInt(id) >> 22n) + TWEPOCH)
  return ms > 1288834974657 && ms < 4102444800000 ? new Date(ms).toISOString() : null
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }
export const unescapeHtml = (s: string): string => s.replace(/&(amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m] ?? m)

const statusUrl = (author: string | null, id: string) => `https://x.com/${author ?? 'i/web'}/status/${id}`

export function parseLikeArchive(js: string): XTweet[] {
  const start = js.indexOf('[')
  if (start < 0) throw new Error('like.js has no list of likes')
  const rows = JSON.parse(js.slice(start)) as { like?: { tweetId?: string; fullText?: string; expandedUrl?: string } }[]
  const out: XTweet[] = []
  for (const r of rows) {
    const id = r.like?.tweetId
    if (!id || !/^\d+$/.test(id)) continue
    out.push({ id, url: statusUrl(null, id), author: null, authorName: null, text: unescapeHtml(r.like?.fullText ?? ''), at: snowflakeDate(id), media: [], quoted: null, full: false })
  }
  return out
}

type J = Record<string, any>

function media(legacy: J): LifeMedia[] {
  const list: J[] = legacy?.extended_entities?.media ?? legacy?.entities?.media ?? []
  return list.map((m) => {
    const variants: J[] = (m.video_info?.variants ?? []).filter((v: J) => v.content_type === 'video/mp4')
    const best = variants.sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0]
    const type = m.type === 'video' || m.type === 'animated_gif' ? m.type : 'photo'
    return { type, url: best?.url ?? m.media_url_https ?? m.url, ...(best ? { preview: m.media_url_https } : {}), ...(m.ext_alt_text ? { alt: m.ext_alt_text } : {}) } as LifeMedia
  })
}

function expandLinksDropMediaLinks(text: string, urls: J[], mediaUrls: string[]): string {
  let t = text
  for (const u of urls) if (u?.url && u?.expanded_url) t = t.split(u.url).join(u.expanded_url)
  for (const m of mediaUrls) t = t.split(m).join('')
  return unescapeHtml(t).trim()
}

export function parseCard(card: J | undefined): LifeCard | undefined {
  const vals: J[] = card?.legacy?.binding_values ?? []
  if (!vals.length) return undefined
  const v: Record<string, J> = {}
  for (const b of vals) if (b?.key) v[b.key] = b.value ?? {}
  const str = (k: string): string | undefined => v[k]?.string_value || undefined
  const img = (k: string): string | undefined => v[k]?.image_value?.url || undefined
  const title = str('title')
  const url = str('card_url') ?? card?.legacy?.url
  if (!title || !url) return undefined
  const name = String(card?.legacy?.name ?? '')
  const large = img('summary_photo_image_large') ?? img('player_image_large')
  const image = large ?? img('thumbnail_image_large') ?? img('thumbnail_image') ?? img('player_image')
  return { url, title, ...(str('vanity_url') || str('domain') ? { domain: str('vanity_url') ?? str('domain') } : {}), ...(str('description') ? { description: str('description') } : {}), ...(image ? { image } : {}), ...(large || /summary_large_image|player/.test(name) ? { large: true } : {}) }
}

export function parseVerified(user: J): 'blue' | 'business' | 'government' | undefined {
  const type = user?.legacy?.verified_type ?? user?.verification?.verified_type
  if (type === 'Business') return 'business'
  if (type === 'Government') return 'government'
  return user?.is_blue_verified || user?.verification?.verified || user?.legacy?.verified ? 'blue' : undefined
}

const num = (v: unknown): number | undefined => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? undefined : Number(v))

export function parseTweet(raw: J | undefined, depth = 0): XTweet | null {
  let r = raw
  if (r?.__typename === 'TweetWithVisibilityResults') r = r.tweet
  if (!r || !r.legacy || !r.rest_id) return null
  const legacy = r.legacy
  const user = r.core?.user_results?.result ?? {}
  const author: string | null = user.core?.screen_name ?? user.legacy?.screen_name ?? null
  const authorName: string | null = user.core?.name ?? user.legacy?.name ?? null
  const note = r.note_tweet?.note_tweet_results?.result
  const mediaUrls = ((legacy.extended_entities?.media ?? legacy.entities?.media ?? []) as J[]).map((m) => m.url).filter(Boolean)
  const text = note?.text ? expandLinksDropMediaLinks(note.text, note.entity_set?.urls ?? [], mediaUrls) : expandLinksDropMediaLinks(legacy.full_text ?? '', legacy.entities?.urls ?? [], mediaUrls)
  const created = legacy.created_at ? new Date(legacy.created_at) : null
  const id = String(r.rest_id)
  const q = depth === 0 ? parseTweet(r.quoted_status_result?.result, 1) : null
  const avatar: string | undefined = (user.avatar?.image_url ?? user.legacy?.profile_image_url_https)?.replace('_normal.', '_bigger.') || undefined
  const verified = parseVerified(user)
  const card = parseCard(r.card)
  return {
    id,
    url: statusUrl(author, id),
    author,
    authorName,
    text,
    at: created && !Number.isNaN(created.getTime()) ? created.toISOString() : snowflakeDate(id),
    media: media(legacy),
    quoted: q
      ? { id: q.id, url: q.url, author: q.author, authorName: q.authorName, text: q.text, at: q.at, ...(q.media.length ? { media: q.media } : {}), ...(q.card ? { card: q.card } : {}), ...(q.avatar ? { avatar: q.avatar } : {}), ...(q.verified ? { verified: q.verified } : {}) }
      : null,
    ...(card ? { card } : {}),
    ...(avatar ? { avatar } : {}),
    ...(verified ? { verified } : {}),
    stats: { likes: num(legacy.favorite_count), reposts: num(legacy.retweet_count), replies: num(legacy.reply_count), views: num(r.views?.count) },
    full: true
  }
}

export function parseTimeline(json: unknown): { tweets: XTweet[]; bottom: string | null } {
  const tweets: XTweet[] = []
  let bottom: string | null = null
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(visit)
    const o = node as J
    if (Array.isArray(o.entries)) {
      for (const e of o.entries as J[]) {
        const content = e?.content ?? {}
        if (content.cursorType === 'Bottom' || String(e?.entryId ?? '').startsWith('cursor-bottom')) bottom = content.value ?? bottom
        const t = parseTweet(content.itemContent?.tweet_results?.result)
        if (t) tweets.push(t)
        for (const it of (content.items ?? []) as J[]) {
          const m = parseTweet(it?.item?.itemContent?.tweet_results?.result)
          if (m) tweets.push(m)
        }
      }
      return
    }
    for (const v of Object.values(o)) visit(v)
  }
  visit(json)
  return { tweets, bottom }
}

export function timelineOp(url: string): 'Likes' | 'Bookmarks' | null {
  const m = /\/i\/api\/graphql\/[^/]+\/(Likes|Bookmarks)(?:\?|$)/.exec(url)
  return m ? (m[1] as 'Likes' | 'Bookmarks') : null
}

export function ftsQuery(q: string): string | null {
  const words = q
    .toLowerCase()
    .split(/[^\p{L}\p{N}_#@$]+/u)
    .map((w) => w.replace(/^[#@$]+/, ''))
    .filter(Boolean)
  if (!words.length) return null
  return words.map((w, i) => `"${w.replace(/"/g, '')}"${i === words.length - 1 ? '*' : ''}`).join(' ')
}

export interface ChromeCookieRow {
  host_key: string
  name: string
  value: string
  encrypted_value: Uint8Array
  path: string
  expires_utc: bigint | number
  is_secure: bigint | number
  is_httponly: bigint | number
  samesite: bigint | number
}

export interface PlainCookie {
  name: string
  value: string
  domain: string
  path: string
  expires: number
  secure: boolean
  httpOnly: boolean
  sameSite: 'Strict' | 'Lax' | 'None'
}

const CHROME_EPOCH_S = 11_644_473_600

export function chromeCookies(rows: ChromeCookieRow[], password: string, dbVersion: number): PlainCookie[] {
  const key = pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1')
  return rows.flatMap((r) => {
    let value = r.value
    const enc = Buffer.from(r.encrypted_value ?? [])
    if (!value && enc.length > 3) {
      if (enc.subarray(0, 3).toString() !== 'v10') return []
      try {
        const d = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '))
        let out = Buffer.concat([d.update(enc.subarray(3)), d.final()])
        if (dbVersion >= 24) out = out.subarray(32)
        value = out.toString('utf8')
      } catch {
        return []
      }
    }
    const expires = Number(r.expires_utc)
    const same = Number(r.samesite)
    return [
      {
        name: r.name,
        value,
        domain: r.host_key,
        path: r.path || '/',
        expires: expires ? Math.floor(expires / 1e6 - CHROME_EPOCH_S) : -1,
        secure: !!Number(r.is_secure) || same === 0,
        httpOnly: !!Number(r.is_httponly),
        sameSite: same === 2 ? 'Strict' : same === 0 ? 'None' : 'Lax'
      }
    ]
  })
}

export const syndicationToken = (id: string): string => ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '')

export function syndicationAvatar(json: unknown): string | null {
  const u = (json as J)?.user?.profile_image_url_https
  return typeof u === 'string' && u.startsWith('https://') ? biggerAvatar(u) : null
}

export const biggerAvatar = (url: string): string => url.replace(/_normal\.(jpe?g|png|gif|webp)$/i, '_bigger.$1')

export function parseSyndication(j: J | undefined, depth = 0): XTweet | null {
  if (!j || j.__typename === 'TweetTombstone' || !j.id_str || !j.user?.screen_name) return null
  const id = String(j.id_str)
  const mediaList: J[] = j.mediaDetails ?? []
  const shown = expandLinksDropMediaLinks(j.text ?? '', j.entities?.urls ?? [], mediaList.map((m) => m.url).filter(Boolean))
  const text = j.note_tweet ? `${shown}…` : shown
  const created = j.created_at ? new Date(j.created_at) : null
  const q = depth === 0 ? parseSyndication(j.quoted_tweet, 1) : null
  const avatar = typeof j.user.profile_image_url_https === 'string' ? biggerAvatar(j.user.profile_image_url_https) : undefined
  const verified = j.user.verified_type === 'Business' ? 'business' : j.user.verified_type === 'Government' ? 'government' : j.user.is_blue_verified || j.user.verified ? 'blue' : undefined
  const card = parseCard(j.card)
  return {
    id,
    url: statusUrl(j.user.screen_name, id),
    author: j.user.screen_name,
    authorName: j.user.name ?? null,
    text,
    at: created && !Number.isNaN(created.getTime()) ? created.toISOString() : snowflakeDate(id),
    media: media({ extended_entities: { media: mediaList } }),
    quoted: q ? { id: q.id, url: q.url, author: q.author, authorName: q.authorName, text: q.text, at: q.at, ...(q.media.length ? { media: q.media } : {}), ...(q.card ? { card: q.card } : {}), ...(q.avatar ? { avatar: q.avatar } : {}), ...(q.verified ? { verified: q.verified } : {}) } : null,
    ...(card ? { card } : {}),
    ...(avatar ? { avatar } : {}),
    ...(verified ? { verified } : {}),
    stats: { likes: num(j.favorite_count), replies: num(j.conversation_count) },
    full: true
  }
}
