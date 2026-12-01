import { backendCall } from './control'
import { lifeItemBlock, type LifeHit, type LifeItem, type LifeView } from '../shared/life'
import type { LifeDashboard } from '../shared/life-metrics'

const FEED = { type: 'string', enum: ['x.likes', 'x.bookmarks'], description: 'Only items in this feed: x.likes (tweets Owner liked) or x.bookmarks (tweets he bookmarked); leave out for all' }

export const LIFE_TOOLS = [
  {
    name: 'life_search',
    description:
      'Search Owner’s life data, kept on his Mac: every tweet he liked or bookmarked on X (synced from his X session every 10 minutes; likes back to his account’s start from his X archive). Words match exactly (all must appear, last one as a prefix); when few match, or with mode "meaning", sgrep finds tweets by what they mean. Best first, each with its url, author, date, which feeds it is in, the text, the quoted tweet and media. Use it when he refers to something he liked, saved or read ("that thread on RL scaling I bookmarked").',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words, or a description of what it was about; empty lists the newest' },
        feed: FEED,
        author: { type: 'string', description: 'Only tweets by this X handle, e.g. karpathy' },
        since: { type: 'string', description: 'Only items created on or after this date (YYYY-MM-DD)' },
        until: { type: 'string', description: 'Only items created before this date (YYYY-MM-DD)' },
        limit: { type: 'number', description: 'How many (default 10, at most 50)' },
        mode: { type: 'string', enum: ['auto', 'words', 'meaning'], description: 'auto (default): words, then meaning when few match' }
      },
      required: ['query']
    }
  },
  {
    name: 'life_get',
    description: 'Read items from Owner’s life data whole, by id (a tweet id or uid like x:2124908697218699315, or a tweet’s x.com link): the full record and a <life-item> block to quote as context.',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } } }, required: ['ids'] }
  },
  {
    name: 'life_sources',
    description: 'Which sources Owner’s life data holds (X likes, X bookmarks), how many items each, when each last synced, how many the last sync added, and any sync error.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'life_metrics',
    description:
      'Owner’s life dashboard (Life › Dashboard): one value per local day for every metric his machines track (Mac screen time, commits, Claude Code and Codex sessions, Learn tutor time, Calendar, browsing, X likes, Apple Health from his exports), each with today, yesterday, 7- and 30-day averages and the week-on-week change, plus which sources are connected and the daily read an agent wrote. Use it when he asks how he is doing, sleeping, working or studying over time.',
    inputSchema: { type: 'object', properties: { days: { type: 'number', description: 'How many recent days of values to include per metric (default 7, at most 30)' } } }
  }
]

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

function brief(i: LifeItem): Record<string, unknown> {
  return {
    id: i.id,
    url: i.url,
    author: i.author ? `@${i.author}` : null,
    name: i.authorName,
    date: i.at?.slice(0, 10) ?? null,
    feeds: i.feeds.map((f) => f.feed),
    text: short(i.text, 1200),
    ...(i.quoted ? { quoted: { url: i.quoted.url, author: i.quoted.author ? `@${i.quoted.author}` : null, text: short(i.quoted.text, 500) } } : {}),
    ...(i.media.length ? { media: i.media.map((m) => `${m.type} ${m.url}`) } : {}),
    ...(i.full ? {} : { note: 'From the X archive: text and date only until a sync reaches it' })
  }
}

export const lifeUid = (raw: string): string => {
  const m = /status\/(\d+)/.exec(raw) ?? /^(?:x:)?(\d+)$/.exec(raw.trim())
  return m ? `x:${m[1]}` : raw.trim()
}

export async function callLifeTool(name: string, a: Record<string, unknown>): Promise<unknown> {
  if (name === 'life_search') {
    const hits = (await backendCall('life.search', [{ query: String(a.query ?? ''), feed: a.feed, author: a.author, since: a.since, until: a.until, limit: Math.min(50, Number(a.limit) || 10), mode: a.mode }])) as LifeHit[]
    return hits.map((h) => ({ ...brief(h), match: h.match }))
  }
  if (name === 'life_get') {
    const ids = (Array.isArray(a.ids) ? a.ids : [a.ids]).map((x) => lifeUid(String(x)))
    const items = (await backendCall('life.get', [ids])) as LifeItem[]
    return items.map((i) => ({ ...i, block: lifeItemBlock(i) }))
  }
  if (name === 'life_sources') {
    const v = (await backendCall('life.view', [])) as LifeView | null
    if (!v) throw new Error('Life data isn’t available here (demo mode)')
    return v
  }
  if (name === 'life_metrics') {
    const d = (await backendCall('life.dashboard', [])) as LifeDashboard | null
    if (!d) throw new Error('Life data isn’t available here (demo mode)')
    const n = Math.max(1, Math.min(30, Number(a.days) || 7))
    const days = d.days.slice(-n)
    return {
      today: d.today,
      read: d.read,
      metrics: d.metrics.map((m) => ({ id: m.def.id, label: m.def.label, unit: m.def.unit, about: m.def.about, ...m.trend, top: m.top, values: Object.fromEntries(days.map((day, i) => [day, m.series[m.series.length - n + i]])) })),
      sources: d.sources.map((s) => ({ id: s.id, status: s.status, note: s.note })),
      proposed: d.proposed.map((p) => `${p.label}: ${p.needs}`)
    }
  }
  throw new Error(`Unknown tool ${name}`)
}
