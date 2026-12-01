import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChatStatusCard } from '@/components/ChatStatusCard'
import { WatchdogBanner } from '@/components/WatchdogBanner'
import { useBoatSync } from '@/data/boat'
import { loadChats } from '@/data/chats'
import { CHATS_POLL_MS } from '@/data/poll-plan'
import { CLOSED_CARDS_KEY, isClosed, settleClosed, type CardOwner, type ClosedCards } from '@/data/closed-cards'
import { useColumns } from '@/data/columns'
import { useFlip } from '@/data/flip'
import { useLeaving } from '@/data/leaving'
import { managedChat } from '@/data/floating-chat'
import { heat } from '@/data/heat'
import { LIVE_MS } from '@/data/live-agents'
import { usePersistentState } from '@/data/persist'
import { usePolled, usePolledPick } from '@/data/polled'
import { loadResources, memory, totals, type ResourcesView } from '@/data/resources'
import { CARD_SORTS, CARD_SORT_KEY, sortCards, useSessionsToTheMinute, type CardSort } from '@/data/sessions'
import { closeChatInPane, gridKeys, openTaskInPane, type Pane } from '@/data/task-links'
import type { SessionSummary } from '../../../../shared/sessions'

export interface GridScope {
  pane: Pane
  label: string
  empty: string
  takes: (cwd: string | null) => boolean
  pinned?: string[]
  groups?: { id: string; label: string; owns: (s: SessionSummary) => boolean }[]
  per?: number
  below?: ReactNode
}

function paintLoad(el: HTMLElement | null, r: ResourcesView | null): void {
  if (!el || !r || r.error || !r.sessions.length) return
  const t = totals(r)
  const set = (part: string, text: string) => {
    const span = el.querySelector(`[data-part="${part}"]`)
    if (span && span.textContent !== text) span.textContent = text
  }
  set('count', String(t.count))
  set('cpu', `${Math.round(t.cpu)}% of ${t.cap}% CPU`)
  set('mem', memory(t.mb))
  const cpu = el.querySelector<HTMLElement>('[data-part="cpu"]')
  const color = heat(t.cpu / t.cap).color
  if (cpu) cpu.style.color = typeof color === 'string' ? color : ''
  el.title = `Every Claude Code session on this computer, not only Neurath’s. Load average ${r.load} on ${r.cores} cores.`
}

function GridLoad({ away: hostCounts }: { away: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const shown = usePolledPick('resources.view', loadResources, 5000, (r) => !!r && !r.error && r.sessions.length > 0, '', (r) => paintLoad(ref.current, r)).value
  if (!shown) return null
  const hosts = hostCounts ? hostCounts.split(' ').map((p) => p.split(':') as [string, string]) : []
  return (
    <span className="hxl-grid-load" ref={ref}>
      <span data-part="count" /> running{hosts.length > 0 && ' here'} · <span data-part="cpu" /> · <span data-part="mem" />
      {hosts.map(([host, n]) => (
        <span key={host} title={`Neurath chats whose turn is running on ${host} now; their processes are there`}> · {n} on {host}</span>
      ))}
    </span>
  )
}

export function ChatGrid({ scope }: { scope: GridScope }) {
  const keys = gridKeys(scope.pane)
  const sessions = useSessionsToTheMinute()
  const recent = sessions.filter((s) => Date.now() - Date.parse(s.updatedAt) < LIVE_MS + 60_000 || scope.pinned?.includes(s.id)).map((s) => s.id).sort()
  const recentIds = new Set(recent)
  const { value: chats, reload: reloadChats } = usePolledPick(
    'agent.chats',
    loadChats,
    CHATS_POLL_MS,
    (all) =>
      all
        ?.filter((c) => (c.running && c.host) || recentIds.has(c.id) || (!!c.transcriptId && recentIds.has(c.transcriptId)))
        .map(({ id, provider, transcriptId, host, running, archived }) => ({ id, provider, transcriptId, host, running, archived })) ?? null,
    recent.join(' ')
  )
  const renameFor = (id: string) => {
    const managed = managedChat({ provider: 'claude-code', id }, chats)
    return managed ? (name: string) => window.neurath.agent.renameChat(managed.id, name).then(reloadChats) : undefined
  }
  const renameBlocked = chats ? 'Started outside Neurath, so its name comes from its log. Open it, then Open in chat takes it over; then it can be renamed.' : 'Reading Neurath’s chats…'
  const [selected] = usePersistentState<string | null>(keys.selected, null)
  const now = Date.now()
  const [sort, setSort] = usePersistentState<CardSort>(CARD_SORT_KEY, 'created')
  const [closed, setClosed] = usePersistentState<ClosedCards>(CLOSED_CARDS_KEY, {})
  useEffect(() => {
    if (sessions.length) setClosed((c) => settleClosed(c, sessions, Date.now()))
  }, [sessions, setClosed])
  const pinned = scope.pinned ?? []
  const archived = new Set((chats ?? []).filter((c) => c.archived).flatMap((c) => [c.id, ...(c.transcriptId ? [c.transcriptId] : [])]))
  const { value: dismissed } = usePolled('cards.dismissed', () => window.neurath.call<ClosedCards>('cards.dismissed'), 3000)
  const live = sortCards(
    sessions.filter((s) => s.provider === 'claude-code' && !s.archived && !archived.has(s.id) && !pinned.includes(s.id) && now - Date.parse(s.updatedAt) < LIVE_MS && (scope.takes(s.cwd) || (scope.pane === 'harness' && !!s.box)) && !isClosed(closed, s) && !isClosed(dismissed ?? {}, s)),
    sort
  )
  const standing = pinned.flatMap((id) => sessions.find((s) => s.provider === 'claude-code' && s.id === id) ?? [])
  const branch = (g: { id: string; owns: (s: SessionSummary) => boolean }, depth: number) => {
    const head = sessions.find((s) => s.provider === 'claude-code' && s.id === g.id)
    const kids = sessions
      .filter((s) => s.provider === 'claude-code' && s.id !== g.id && !pinned.includes(s.id) && g.owns(s) && !archived.has(s.id) && !isClosed(closed, s) && !isClosed(dismissed ?? {}, s))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, scope.per ?? 3)
    return [...(head ? [{ s: head, depth, standing: true }] : []), ...kids.map((s) => ({ s, depth: depth + 1, standing: false }))]
  }
  const grouped = scope.groups?.map((g) => branch(g, 0))
  const shown = grouped ? grouped.flat().map((x) => x.s) : [...standing, ...live]
  useBoatSync()
  const onBoat = shown.filter((s) => s.box).length
  const hostOf = (id: string) => managedChat({ provider: 'claude-code', id }, chats)?.host
  const away = Object.entries(
    (chats ?? []).reduce<Record<string, number>>((n, c) => (c.running && c.host ? { ...n, [c.host]: (n[c.host] ?? 0) + 1 } : n), {})
  ).map(([host, n]) => `${host}:${n}`).join(' ')
  const [closeError, setCloseError] = useState<string | null>(null)
  const ownerOf = (id: string): CardOwner | null => {
    if (!chats) return null
    const managed = managedChat({ provider: 'claude-code', id }, chats)
    return !managed ? 'outside' : managed.running ? 'running' : 'neurath'
  }
  const closeCard = async (s: { id: string; updatedAt: string }, stop: boolean) => {
    setCloseError(null)
    const latest = sessions.find((x) => x.id === s.id)?.updatedAt ?? s.updatedAt
    const before = closed[s.id]
    setClosed((c) => ({ ...c, [s.id]: { at: latest > s.updatedAt ? latest : s.updatedAt, settling: true } }))
    if (selected === s.id) closeChatInPane(scope.pane)
    try {
      await window.neurath.call('agent.closeCard', s.id, stop)
    } catch (e) {
      setClosed((c) => {
        const { [s.id]: _, ...rest } = c
        return before ? { ...rest, [s.id]: before } : rest
      })
      setCloseError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
      return
    }
    void reloadChats()
  }
  const cardsRef = useRef<HTMLDivElement>(null)
  const columns = useColumns(cardsRef, 210, 8, shown.length > 0)
  const cards = useLeaving(shown)
  useFlip(cardsRef, cards.map((c) => c.item.id).join(' '))
  const picked = selected ? { id: selected } : null
  const select = (id: string) => {
    if (selected === id) closeChatInPane(scope.pane)
    else {
      const s = shown.find((x) => x.id === id)
      openTaskInPane({ id, title: s?.title ?? '', cwd: s?.cwd ?? '' }, false, scope.pane)
    }
  }
  const act = useRef({ select, closeCard, renameFor })
  act.current = { select, closeCard, renameFor }
  const cardProps = (s: SessionSummary) => {
    const renamable = !!renameFor(s.id)
    return {
      rename: renamable ? (name: string) => act.current.renameFor(s.id)?.(name) ?? Promise.resolve() : undefined,
      onSelect: () => act.current.select(s.id),
      onClose: (stop: boolean) => act.current.closeCard(s, stop)
    }
  }
  return (
    <div className="hxl-grid" aria-label={scope.label}>
      <header className="hxl-grid-head muted small">
        <span title={grouped ? `Each standing chat, and under it its ${scope.per ?? 3} newest sessions: tasks it started, and chats in its repo` : `${scope.label} that wrote to their log in the last hour${standing.length ? ', after the standing chats, which always show' : ''}`}>
          {grouped ? `${pinned.length} chats · their ${scope.per ?? 3} newest sessions` : <>
          {standing.length > 0 && `${standing.length} standing · `}
          {live.length} chat{live.length === 1 ? '' : 's'} · last hour</>}
          {onBoat > 0 && <span title="Of them, chats running on your boat boxes"> · {onBoat} on boat</span>}
        </span>
        {!grouped && <select className="input hxl-grid-sort" aria-label="Sort chats" title="Order of the chat cards" value={sort} onChange={(e) => setSort(e.target.value as CardSort)}>
          {CARD_SORTS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>}
        <GridLoad away={away} />
      </header>
      <WatchdogBanner />
      {closeError && (
        <p className="hxl-grid-error small" role="alert">
          Couldn’t close it: {closeError}
          <button type="button" className="btn btn-ghost btn-sm" data-action="local" onClick={() => setCloseError(null)}>
            Dismiss
          </button>
        </p>
      )}
      {grouped ? (
        <div className={`hxl-cards is-grouped${scope.below && !picked ? ' has-below' : ''}`}>
          {grouped.map((col, c) => (
            <div key={scope.groups![c].id} className="hxl-cards-col">
              <h4 className="hxl-cards-label">{scope.groups![c].label}</h4>
              {col.map(({ s, depth, standing }, i) => (
                <div key={s.id} className="hxl-cards-depth" data-depth={depth}>
                  <ChatStatusCard provider={s.provider} id={s.id} title={s.title} box={s.box} host={hostOf(s.id)} {...cardProps(s)} renameBlocked={renameBlocked} updatedAt={s.updatedAt} selected={picked?.id === s.id} sub={i > 0} owner={ownerOf(s.id)} {...(standing ? { onClose: async () => setCloseError('A standing chat stays: it is one the orchestrator routes to') } : {})} />
                  {standing && col.length === 1 && <p className="hxl-cards-none small muted">No sessions of its own yet</p>}
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : cards.length === 0 ? (
        <p className="convs-empty muted">{scope.empty}</p>
      ) : (
        <div className="hxl-cards" ref={cardsRef}>
          {Array.from({ length: columns }, (_, c) => (
            <div key={c} className="hxl-cards-col">
              {cards
                .filter((_, i) => i % columns === c)
                .map(({ item: s, leaving }) => leaving ? (
                  <div key={s.id} className="hxl-card-leaving" aria-hidden>
                    <ChatStatusCard provider={s.provider} id={s.id} title={s.title} box={s.box} host={hostOf(s.id)} {...cardProps(s)} renameBlocked={renameBlocked} updatedAt={s.updatedAt} selected={false} owner={ownerOf(s.id)} />
                  </div>
                ) : (
                  <ChatStatusCard key={s.id} provider={s.provider} id={s.id} title={s.title} box={s.box} host={hostOf(s.id)} {...cardProps(s)} renameBlocked={renameBlocked} updatedAt={s.updatedAt} selected={picked?.id === s.id} owner={ownerOf(s.id)} />
                ))}
            </div>
          ))}
        </div>
      )}
      {scope.below && !picked && <div className="hxl-grid-below">{scope.below}</div>}
    </div>
  )
}
