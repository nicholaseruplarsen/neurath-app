import { useEffect, useMemo, useState } from 'react'
import type { ChatMatch, ChatSummary } from '../../../shared/agent'
import { usePolled } from '@/data/polled'
import { loadChats } from '@/data/chats'
import { CHATS_POLL_MS } from '@/data/poll-plan'
import { useInbox } from '@/data/inbox'
import { useSessions } from '@/data/sessions'
import { plainError } from '@/data/floating-chat'
import type { AgentName } from '../../../shared/inbox'
import type { Provider, SessionSummary } from '../../../shared/sessions'

export interface ChatResult {
  provider: Provider
  id: string
  title: string
  cwd: string | null
  updatedAt: string
  harness: boolean
  agent: string | null
  snippet: string | null
  earlier?: string[]
  head?: string
}

const newest = (a: ChatResult, b: ChatResult) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)

const fromChat = (c: ChatSummary, agent: string | null, snippet: string | null = null): ChatResult => ({
  provider: 'claude-code',
  id: c.id,
  title: c.title,
  cwd: null,
  updatedAt: c.updatedAt,
  harness: true,
  agent,
  snippet,
  ...(c.earlier?.length ? { earlier: c.earlier } : {})
})

export function withSegments(results: ChatResult[], chats: ChatSummary[], open: ReadonlySet<string>, names: Record<string, AgentName> = {}): ChatResult[] {
  const byId = new Map(chats.map((c) => [c.id, c]))
  return results.flatMap((r) => [
    r,
    ...(open.has(r.id) ? (r.earlier ?? []).flatMap((id) => {
      const c = byId.get(id)
      return c ? [{ ...fromChat(c, r.agent ?? names[id]?.name ?? null), earlier: undefined, head: r.id }] : []
    }) : [])
  ])
}
const fromSession = (s: SessionSummary): ChatResult => ({ provider: s.provider, id: s.id, title: s.title, cwd: s.cwd, updatedAt: s.updatedAt, harness: false, agent: null, snippet: null })

export function chatResults(query: string, chats: ChatSummary[], matches: ChatMatch[] | null, sessions: SessionSummary[], names: Record<string, AgentName> = {}): ChatResult[] {
  const harnessIds = new Set(chats.flatMap((c) => (c.transcriptId && c.transcriptId !== c.id ? [c.id, c.transcriptId] : [c.id])))
  const others = sessions.filter((s) => !(s.provider === 'claude-code' && harnessIds.has(s.id)))
  const q = query.trim().toLowerCase()
  if (!q) {
    return [...chats.filter((c) => !c.archived && !c.empty && !c.rolledInto).map((c) => fromChat(c, names[c.id]?.name ?? null)), ...others.filter((s) => !s.archived).map(fromSession)].sort(newest).slice(0, 30)
  }
  const named: [number, ChatResult][] = []
  const titled: ChatResult[] = []
  const foldered: ChatResult[] = []
  const said: ChatResult[] = []
  const matched = new Map((matches ?? []).map((m) => [m.chat.id, m]))
  for (const c of chats) {
    if (c.rolledInto) continue
    const m = [c.id, ...(c.earlier ?? [])].map((id) => matched.get(id)).find((x) => x?.snippets.length)
    const agent = names[c.id]?.name ?? null
    const name = agent?.toLowerCase() ?? ''
    if (agent && name.includes(q)) named.push([name === q ? 0 : name.startsWith(q) ? 1 : 2, fromChat(c, agent)])
    else if (c.title.toLowerCase().includes(q)) titled.push(fromChat(c, agent))
    else if (m?.snippets.length) said.push(fromChat(c, agent, m.snippets[0].text.trim()))
  }
  const byName = named.sort(([a, x], [b, y]) => a - b || newest(x, y)).map(([, r]) => r)
  for (const s of others) {
    if (s.title.toLowerCase().includes(q)) titled.push(fromSession(s))
    else if ((s.cwd ?? '').toLowerCase().includes(q)) foldered.push(fromSession(s))
  }
  return [...byName, ...titled.sort(newest), ...foldered.sort(newest), ...said.sort(newest)].slice(0, 60)
}

const answered = new Map<string, ChatMatch[]>()
const ANSWERS_KEPT = 50

export const knownMatches = (q: string): ChatMatch[] | null => answered.get(q) ?? null

export function rememberMatches(q: string, m: ChatMatch[]): void {
  answered.delete(q)
  answered.set(q, m)
  if (answered.size > ANSWERS_KEPT) answered.delete(answered.keys().next().value!)
}

const EMPTY: never[] = []
const NO_NAMES: Record<string, AgentName> = {}

export function useChatSearch(query: string) {
  const [matches, setMatches] = useState<ChatMatch[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { sessions, loaded } = useSessions()
  const { value: chatList, error: chatsError } = usePolled('agent.chats', loadChats, CHATS_POLL_MS)
  const chats = chatList ?? EMPTY
  const names = useInbox()?.names ?? NO_NAMES
  const q = query.trim()
  useEffect(() => {
    if (!q) {
      setMatches(null)
      setSearching(false)
      return
    }
    let alive = true
    const known = knownMatches(q)
    if (known) setMatches(known)
    setSearching(true)
    const t = setTimeout(
      () =>
        window.neurath.agent.searchChats(q, true).then(
          (m) => {
            rememberMatches(q, m)
            if (!alive) return
            setError(null)
            setMatches(m)
            setSearching(false)
          },
          (e: Error) => {
            if (!alive) return
            setError(plainError(e))
            setSearching(false)
          }
        ),
      80
    )
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q])
  const results = useMemo(() => chatResults(q, chats, matches, sessions, names), [q, chats, matches, sessions, names])
  return { q, results, chats, names, searching, loaded, error: error ?? chatsError ?? null }
}
