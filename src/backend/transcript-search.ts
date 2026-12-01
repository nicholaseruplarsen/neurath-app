import type { SessionCatalog } from './sessions'
import type { SessionSummary } from '../shared/sessions'
import type { ManagedChat } from './chats'

export interface TranscriptQuery {
  query?: string
  chat?: string
  machine?: string
  since?: string
  until?: string
  limit?: number
  local?: boolean
}

export interface TranscriptHit {
  id: string
  provider: string
  name: string | null
  machine: string
  at: string
  startedAt: string | null
  cwd: string | null
  matches: number
  snippets: { role: string; text: string }[]
  link: string
  alsoOn?: string[]
}

export interface TranscriptSearch {
  matches: number
  hits: TranscriptHit[]
  machines: Record<string, { ok: boolean; indexed?: number; total?: number; error?: string }>
  more?: string
  note?: string
}

const REGEX_CHARS = /[\\^$.|?*+()[\]{}]/

export function patternOf(query: string): RegExp | null {
  const q = query.trim()
  const slashed = /^\/(.+)\/([a-z]*)$/.exec(q)
  if (slashed) return new RegExp(slashed[1], slashed[2].includes('i') ? slashed[2] : `${slashed[2]}i`)
  if (!REGEX_CHARS.test(q)) return null
  try {
    return new RegExp(q, 'i')
  } catch {
    return null
  }
}

function bound(s: string | undefined, end: boolean): number | null {
  const t = s?.trim()
  if (!t) return null
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(t) ? `${t}T${end ? '23:59:59.999' : '00:00:00'}` : t)
  if (Number.isNaN(ms)) throw new Error(`Not a date: ${s} (use 2026-11-13 or 2026-11-13T14:00)`)
  return ms
}

export async function searchHere(sessions: SessionCatalog, chats: ManagedChat[], names: Record<string, string>, machine: string, q: TranscriptQuery): Promise<TranscriptSearch> {
  const query = String(q.query ?? '').trim()
  if (!query) throw new Error('Pass query: words that must all appear, or a regular expression')
  const limit = Math.max(1, Math.min(200, Number(q.limit) || 20))
  const re = patternOf(query)
  const { found, sessions: all } = await sessions.searchText(query, re, 2000)
  const byId = new Map<string, SessionSummary>(all.map((s) => [`${s.provider}:${s.id}`, s]))
  const chatOf = new Map(chats.map((c) => [c.provider === 'codex' ? (c.codexSessionId ?? c.id) : c.id, c]))
  const since = bound(q.since, false)
  const until = bound(q.until, true)
  const chat = q.chat?.trim().toLowerCase()
  const hits: TranscriptHit[] = []
  for (const h of found.hits) {
    const s = byId.get(`${h.provider}:${h.id}`)
    if (!s) continue
    const at = Date.parse(s.updatedAt)
    if (since !== null && at < since) continue
    if (until !== null && (s.startedAt ? Date.parse(s.startedAt) : at) > until) continue
    const c = chatOf.get(h.id)
    if (chat && !h.id.toLowerCase().startsWith(chat) && !(c && c.id.toLowerCase().startsWith(chat))) continue
    hits.push({
      id: c?.id ?? h.id,
      provider: h.provider,
      name: names[c?.id ?? h.id] ?? c?.title ?? s.title ?? null,
      machine: s.box ?? c?.host ?? (c?.home && c.home !== 'mac' ? c.home : null) ?? machine,
      at: s.updatedAt,
      startedAt: s.startedAt,
      cwd: s.cwd,
      matches: h.matches,
      snippets: h.snippets.slice(0, 4).map((x) => ({ role: x.role, text: x.text })),
      link: `#/session/${h.provider}/${h.id}`
    })
  }
  hits.sort((a, b) => b.at.localeCompare(a.at))
  return { matches: hits.length, hits: q.local ? hits : hits.slice(0, limit), machines: { [machine]: { ok: true, indexed: found.indexed, total: found.total } } }
}

export async function searchEverywhere(here: () => Promise<TranscriptSearch>, machine: string, remote: { name: string; call: (q: TranscriptQuery) => Promise<unknown> } | null, q: TranscriptQuery): Promise<TranscriptSearch> {
  const limit = Math.max(1, Math.min(200, Number(q.limit) || 20))
  const want = q.machine?.trim().toLowerCase()
  const mine = !want || want === machine.toLowerCase()
  const theirs = !!remote && !q.local && (!want || want === remote.name.toLowerCase())
  const [a, b] = await Promise.allSettled([mine ? here() : Promise.resolve(null), theirs ? remote!.call({ ...q, local: true }) : Promise.resolve(null)])
  const machines: TranscriptSearch['machines'] = {}
  const all: TranscriptHit[] = []
  if (a.status === 'rejected') throw a.reason
  if (a.value) {
    Object.assign(machines, a.value.machines)
    all.push(...a.value.hits)
  }
  if (remote && theirs) {
    if (b.status === 'fulfilled' && b.value && typeof b.value === 'object') {
      const r = b.value as TranscriptSearch
      Object.assign(machines, r.machines)
      all.push(...(r.hits ?? []))
    } else machines[remote.name] = { ok: false, error: b.status === 'rejected' ? (b.reason as Error).message : 'no answer' }
  }
  const merged = new Map<string, TranscriptHit>()
  for (const h of all.sort((x, y) => y.at.localeCompare(x.at))) {
    const k = `${h.provider}:${h.id}`
    const kept = merged.get(k)
    if (!kept) merged.set(k, h)
    else if (kept.machine !== h.machine) kept.alsoOn = [...new Set([...(kept.alsoOn ?? []), h.machine])]
  }
  const hits = [...merged.values()]
  const warming = Object.entries(machines).filter(([, m]) => m.ok && (m.indexed ?? 0) < (m.total ?? 0))
  return {
    matches: hits.length,
    hits: hits.slice(0, limit),
    machines,
    ...(warming.length ? { note: `Still reading transcripts on ${warming.map(([n, m]) => `${n} (${m.indexed} of ${m.total})`).join(', ')}; search again in a minute for the rest.` } : {}), ...(hits.length > limit ? { more: `${hits.length - limit} older matches; narrow the search, or pass until or a higher limit.` } : {}) }
}
