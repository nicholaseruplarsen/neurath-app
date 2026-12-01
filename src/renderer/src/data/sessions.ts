import { useEffect, useState } from 'react'
import { backendListPoll, usePolled, usePolledPick } from './polled'
import type { ActivityView, Provider, SessionHit, SessionSearch, SessionSummary, SessionTranscript } from '../../../shared/sessions'
import { everyVisible } from './visible'
import { countMemory } from './heap-census'

export type { Provider, SessionHit, SessionSearch, SessionSummary, SessionTranscript }

const LIST_POLL_MS = 5000

export function useDemoMode(): { demo: boolean | null; error: string | null; filesRoot: string | null } {
  const [state, setState] = useState<{ demo: boolean | null; error: string | null; filesRoot: string | null }>({ demo: null, error: null, filesRoot: null })
  useEffect(() => {
    Promise.resolve()
      .then(() => window.neurath.config())
      .then(
        (c) => setState({ demo: c.demo, error: null, filesRoot: c.filesRoot }),
        (e: unknown) => setState({ demo: false, error: e instanceof Error ? e.message : String(e), filesRoot: null })
      )
  }, [])
  return state
}

const loadSessions = backendListPoll<SessionSummary[]>('sessions.list')

export function useSessions(): { sessions: SessionSummary[]; loaded: boolean } {
  const { value } = usePolled('sessions.list', loadSessions, LIST_POLL_MS)
  return { sessions: value ?? [], loaded: value !== null }
}

const toMinute = (iso: string) => new Date(Math.floor(Date.parse(iso) / 60_000) * 60_000).toISOString()

export function useSessionsToTheMinute(): SessionSummary[] {
  return usePolledPick('sessions.list', loadSessions, LIST_POLL_MS, (all) => (all ?? []).map((s) => ({ ...s, updatedAt: toMinute(s.updatedAt) }))).value
}

export function useSessionIdsStarting(prefix: string): string[] | null {
  return usePolledPick('sessions.list', loadSessions, LIST_POLL_MS, (all) => (all ? all.filter((x) => x.provider === 'claude-code' && x.id.startsWith(prefix)).map((x) => x.id) : null), `ids:${prefix}`).value
}

export function useSessionNamed(provider: Provider, id: string | null): Pick<SessionSummary, 'title' | 'cwd' | 'box'> | null {
  return usePolledPick(
    'sessions.list',
    loadSessions,
    LIST_POLL_MS,
    (all) => {
      const s = id ? all?.find((x) => x.id === id && x.provider === provider) : undefined
      return s ? { title: s.title, cwd: s.cwd, box: s.box } : null
    },
    `${provider}:${id}`
  ).value
}

export function useSessionSearch(query: string): { result: SessionSearch | null; error: string | null } {
  const [state, setState] = useState<{ result: SessionSearch | null; error: string | null }>({ result: null, error: null })
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) {
      setState({ result: null, error: null })
      return
    }
    let alive = true
    let asking = false
    let stopAsking: (() => void) | null = null
    const ask = () => {
      if (asking || !alive) return
      asking = true
      window.neurath
        .call<SessionSearch>('sessions.searchAll', q)
        .then(
          (result) => {
            if (!alive) return
            setState({ result, error: null })
            if (result.indexed < result.total) stopAsking ??= everyVisible(ask, 1000)
            else stopAsking?.()
          },
          (e: Error) => {
            if (!alive) return
            stopAsking?.()
            setState({ result: null, error: e.message })
          }
        )
        .finally(() => (asking = false))
    }
    const timer = setTimeout(ask, 200)
    return () => {
      alive = false
      clearTimeout(timer)
      stopAsking?.()
    }
  }, [query])
  return state
}

export function findTermFor(hit: SessionHit, query: string): string {
  const q = query.trim()
  return hit.phrase ? q : q.split(/\s+/).reduce((a, b) => (b.length > a.length ? b : a), '')
}

const transcripts = new Map<string, SessionTranscript | null>()
countMemory('sessions.transcripts', () => transcripts)

export function useTranscript(provider: Provider, id: string, limit?: number): { transcript: SessionTranscript | null; loaded: boolean } {
  const cacheKey = `${provider}:${id}:${limit ?? ''}`
  const cached = () => (transcripts.has(cacheKey) ? { transcript: transcripts.get(cacheKey)!, loaded: true } : { transcript: null, loaded: false })
  const [state, setState] = useState<{ transcript: SessionTranscript | null; loaded: boolean }>(cached)
  useEffect(() => {
    let alive = true
    const seen = transcripts.get(cacheKey)
    let lastKey = seen === undefined ? '' : seen ? `${seen.summary.updatedAt}:${seen.summary.sizeBytes}` : 'none'
    const load = () =>
      window.neurath.sessions.read(provider, id, limit).then((transcript) => {
        transcripts.set(cacheKey, transcript)
        const key = transcript ? `${transcript.summary.updatedAt}:${transcript.summary.sizeBytes}` : 'none'
        if (alive && key !== lastKey) {
          lastKey = key
          setState({ transcript, loaded: true })
        }
      })
    load()
    const stop = everyVisible(load, 3000)
    return () => {
      alive = false
      stop()
    }
  }, [provider, id, limit])
  useEffect(() => setState(cached()), [provider, id])
  return state
}

export function recentlyUpdated(s: SessionSummary, now = Date.now()): boolean {
  return now - Date.parse(s.updatedAt) < 10 * 60_000
}

const QUIET_MS = 60_000

export function needsYou(s: SessionSummary, seenAt: string | undefined, since: string, now = Date.now()): boolean {
  const updated = Date.parse(s.updatedAt)
  return updated > Date.parse(seenAt ?? since) && now - updated > QUIET_MS
}

export function providerLabel(p: Provider): string {
  return p === 'codex' ? 'Codex' : 'Claude Code'
}

export function sessionHash(s: { provider: Provider; id: string }): string {
  return `#/session/${s.provider}/${encodeURIComponent(s.id)}`
}

export function relativeTime(iso: string | null, now = Date.now()): string {
  if (!iso) return 'unknown'
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return DAY.format(new Date(iso))
}

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const CLOCK = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export function clockTime(iso: string | null): string {
  if (!iso) return ''
  return CLOCK.format(new Date(iso))
}

interface FolderGroup {
  key: string
  folder: string | null
  name: string
  sessions: SessionSummary[]
  latest: string
}

export function groupByFolder(sessions: SessionSummary[]): FolderGroup[] {
  const groups = new Map<string, FolderGroup>()
  for (const s of sessions) {
    const key = s.cloud ? '\0cloud' : (s.cwd ?? '')
    let g = groups.get(key)
    if (!g) {
      g = { key, folder: s.cloud ? null : s.cwd, name: s.cloud ? 'Cloud' : folderName(s.cwd), sessions: [], latest: s.updatedAt }
      groups.set(key, g)
    }
    g.sessions.push(s)
    if (s.updatedAt > g.latest) g.latest = s.updatedAt
  }
  return [...groups.values()].sort((a, b) => b.latest.localeCompare(a.latest))
}

export function withForks(sessions: SessionSummary[]): { rows: { session: SessionSummary; depth: number }[] }[] {
  const ids = new Set(sessions.map((s) => s.id))
  const children = new Map<string, SessionSummary[]>()
  for (const s of sessions) if (s.forkOf && s.forkOf !== s.id && ids.has(s.forkOf)) children.set(s.forkOf, [...(children.get(s.forkOf) ?? []), s])
  const placed = new Set<string>()
  const rows = (s: SessionSummary, depth: number): { session: SessionSummary; depth: number }[] => {
    if (placed.has(s.id)) return []
    placed.add(s.id)
    return [{ session: s, depth }, ...(children.get(s.id) ?? []).flatMap((c) => rows(c, depth + 1))]
  }
  const roots = sessions.filter((s) => !(s.forkOf && ids.has(s.forkOf) && s.forkOf !== s.id))
  const out = roots.map((s) => ({ rows: rows(s, 0) }))
  for (const s of sessions) if (!placed.has(s.id)) out.push({ rows: rows(s, 0) })
  return out
}

export function folderName(cwd: string | null): string {
  if (!cwd) return 'Unknown folder'
  return cwd.split('/').filter(Boolean).at(-1) ?? '/'
}

export function tildePath(cwd: string | null): string {
  return cwd ? cwd.replace(/^\/Users\/[^/]+/, '~') : ''
}

export type { ActivityView, Orchestration } from '../../../shared/sessions'

export function useActivity(): { activity: ActivityView | null } {
  const { value } = usePolled('sessions.activity', () => window.neurath.sessions.activity(), LIST_POLL_MS)
  return { activity: value }
}

export type CardSort = 'created' | 'created-asc' | 'activity' | 'name'
export const CARD_SORT_KEY = 'harness.grid.sort'
export const CARD_SORTS: { value: CardSort; label: string }[] = [
  { value: 'created', label: 'Newest first' },
  { value: 'created-asc', label: 'Oldest first' },
  { value: 'activity', label: 'Latest activity' },
  { value: 'name', label: 'Name' }
]

export function sortCards<T extends { startedAt: string | null; updatedAt: string; title: string }>(list: T[], by: CardSort): T[] {
  const started = (s: T) => s.startedAt ?? s.updatedAt
  const out = [...list]
  if (by === 'created') out.sort((a, b) => started(b).localeCompare(started(a)))
  else if (by === 'created-asc') out.sort((a, b) => started(a).localeCompare(started(b)))
  else if (by === 'activity') out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  else out.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }))
  return out
}

export const CARD_OPEN_KEY = 'harness.grid.open'

export type CardIcons = 'big' | 'small'
export const CARD_ICONS_KEY = 'harness.cardIcons'
