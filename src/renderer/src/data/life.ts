import { usePolled, type Polled } from '@/data/polled'
import type { LifeHit, LifeQuery, LifeView } from '../../../shared/life'
import type { LifeDashboard } from '../../../shared/life-metrics'

export type DashboardAnswer = { dash: LifeDashboard | null; missing: boolean }

const olderDash = (e: unknown) => /unknown backend method life\.dashboard/i.test(e instanceof Error ? e.message : String(e))

export function useLifeDashboard(): Polled<DashboardAnswer> {
  return usePolled(
    'life.dashboard',
    () => window.neurath.call<LifeDashboard>('life.dashboard').then((dash) => ({ dash, missing: false }), (e) => (olderDash(e) ? { dash: null, missing: true } : Promise.reject(e))),
    (v) => (v?.dash?.collecting ? 3_000 : 60_000)
  )
}

export const LIFE_VIEW_KEY = 'life.view'
export const LIFE_DASH_WIDTH_KEY = 'life.dashWidth'
export const LIFE_METRIC_KEY = 'life.metric'

export type LifeAnswer = { view: LifeView | null; missing: boolean }

const older = (e: unknown) => /unknown backend method life\.view/i.test(e instanceof Error ? e.message : String(e))

export function useLife(): Polled<LifeAnswer> {
  return usePolled(
    'life.view',
    () => window.neurath.call<LifeView>('life.view').then((view) => ({ view, missing: false }), (e) => (older(e) ? { view: null, missing: true } : Promise.reject(e))),
    (v) => (v?.view?.sources.some((s) => s.running) ? 3_000 : 20_000)
  )
}

export const lifeSearch = (query: string, limit = 8): Promise<LifeHit[]> => window.neurath.call<LifeHit[]>('life.search', { query, limit, mode: 'words' })

export function syncBlocked(v: LifeView): string | undefined {
  if (!v.x.browser) return 'The X sync needs Brave Browser on this Mac'
  if (!v.x.profile) return 'Sign in to X first: the sync reads X through its own signed-in browser profile'
  if (v.x.signInOpen) return 'Close the X sign-in window first; the sync starts when it closes'
  if (v.sources.some((s) => s.running)) return 'A sync is running'
  return undefined
}

export function signInBlocked(v: LifeView): string | undefined {
  if (!v.x.browser) return 'Signing in for the sync needs Brave Browser on this Mac'
  return undefined
}

export const LIFE_QUERY_KEY = 'life.query'
export const LIFE_FEED_KEY = 'life.feed'
export const LIFE_SELECTED_KEY = 'life.selected'
export const LIFE_SOURCES_WIDTH_KEY = 'life.sourcesWidth'

export const lifeFind = (q: LifeQuery): Promise<LifeHit[]> => window.neurath.call<LifeHit[]>('life.search', q)

export function openTweet(hit: Pick<LifeHit, 'url'>): void {
  if (/^https:\/\/(x|twitter)\.com\//.test(hit.url)) window.open(hit.url, '_blank', 'noopener')
}

const compact = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n))

export function hitStats(hit: Pick<LifeHit, 'stats'>): { label: string; text: string; exact: string }[] {
  const s = hit.stats ?? {}
  const rows: [number | undefined, string][] = [[s.replies, 'replies'], [s.reposts, 'reposts'], [s.likes, 'likes'], [s.views, 'views']]
  return rows.filter((r): r is [number, string] => typeof r[0] === 'number').map(([n, label]) => ({ label, text: compact(n), exact: n.toLocaleString() }))
}

export function hitFeeds(hit: Pick<LifeHit, 'feeds'>): string {
  const f = new Set(hit.feeds.map((x) => x.feed))
  return [f.has('x.likes') && 'liked', f.has('x.bookmarks') && 'bookmarked'].filter(Boolean).join(', ')
}

export function hitDate(iso: string, now = new Date()): string {
  const d = new Date(iso)
  return d.toLocaleDateString('en', d.getFullYear() === now.getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' })
}

export type TweetToken = { kind: 'text' | 'url' | 'mention' | 'tag'; text: string; href?: string }

export function tweetTokens(text: string, dropTrailingUrl = false): TweetToken[] {
  const out: TweetToken[] = []
  const re = /(https?:\/\/[^\s]+)|(^|[^\w@])@(\w{1,15})|(^|[^\w&#])([#$][\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*)/gu
  let at = 0
  let body = text
  if (dropTrailingUrl) {
    const m = /\s*https?:\/\/\S+\s*$/.exec(body)
    if (m) body = body.slice(0, m.index)
  }
  for (let m = re.exec(body); m; m = re.exec(body)) {
    const lead = m[2] ?? m[4] ?? ''
    const start = m.index + lead.length
    if (start > at) out.push({ kind: 'text', text: body.slice(at, start) })
    if (m[1]) {
      const bare = m[1].replace(/^https?:\/\/(www\.)?/, '')
      out.push({ kind: 'url', text: bare.length > 26 ? `${bare.slice(0, 25)}…` : bare, href: m[1] })
    } else if (m[3]) out.push({ kind: 'mention', text: `@${m[3]}`, href: `https://x.com/${m[3]}` })
    else {
      const tag = m[5]
      out.push({ kind: 'tag', text: tag, href: tag.startsWith('$') ? `https://x.com/search?q=${encodeURIComponent(tag)}` : `https://x.com/hashtag/${encodeURIComponent(tag.slice(1))}` })
    }
    at = m.index + m[0].length
  }
  if (at < body.length) out.push({ kind: 'text', text: body.slice(at) })
  return out
}

export function tweetTime(iso: string, now = new Date()): string {
  const s = Math.max(0, (now.getTime() - new Date(iso).getTime()) / 1000)
  if (s < 60) return `${Math.floor(s)}s`
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return hitDate(iso, now)
}

const xCount = (n: number): string => {
  const [d, unit] = n >= 1e9 ? [1e9, 'B'] : n >= 1e6 ? [1e6, 'M'] : n >= 1e3 ? [1e3, 'K'] : [1, '']
  return d === 1 ? String(n) : `${(Math.floor((n / d) * 10) / 10).toFixed(1).replace(/\.0$/, '')}${unit}`
}

export const hitCount = (n: number | undefined): string => (typeof n === 'number' && n > 0 ? xCount(n) : '')
