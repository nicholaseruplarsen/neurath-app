import { memo, useEffect, useRef, useState, type CSSProperties } from 'react'
import { BOARD_CHANNEL_KEY, BOARD_KEEP_WARM_MS, BOARD_SHORTCUT, SIDEBAR_VIEW_KEY, boardChannel, keepBoardWarm, useBoardShortcut, warmBoards, type SidebarView } from '@/data/board'
import { useFlip } from '@/data/flip'
import { everyVisible } from '@/data/visible'
import { Icon } from '@/components/icons'
import { ProviderIcon } from '@/components/ui'
import { sidebarSessions } from '@/data/fixtures'
import { loadPersistent, updatePersistent, usePersistentState } from '@/data/persist'
import { groupByFolder, withForks, recentlyUpdated, needsYou, type SessionSummary, providerLabel, sessionHash, tildePath, useSessions, type Provider } from '@/data/sessions'
import { requestOpenChat } from '@/data/requests'
import { GitGraph } from '@/components/GitGraph'
import { ProjectMark } from '@/components/ProjectMark'
import { projectHash, useProjects } from '@/data/projects'
import { newCoordinatorProject, useCoordinators } from '@/data/tasks'
import { goHome, onHome, openAgent } from '@/data/home'
import { InboxList } from '@/components/Inbox'
import { AgentAvatar } from '@/components/AgentAvatar'
import { chatOpenProps } from '@/data/chat-open'
import { arrangeRows, foldedWithArchived, FOLDED_KEY, GROUP_OF_KEY, GROUP_PINS_KEY, GROUPED_KEY, GROUPS_KEY, PINS_KEY, useInbox, type ListSide } from '@/data/inbox'
import { SIDEBAR_SUBAGENTS, useActiveSubagents, type ActiveSubagent } from '@/data/graph'
import { agentHash } from '@/data/graph-route'
import { statusLabel } from '@/data/graph-layout'
import { useCentre } from '@/data/agent-view'
import { startChatDrag } from '@/data/chat-groups'
import type { Route } from '@/data/route'

const toHarness = goHome

const errorText = (e: Error) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export function DemoSessionsNav({ go }: { go: (r: Route) => void }) {
  return (
    <>
      <div className="nav-section">
        <div className="nav-section-title">Recently updated</div>
        {sidebarSessions.inProgress.map((s) => (
          <button key={s.id} type="button" className="nav-session" onClick={() => go('conversation')}>
            <span className={`live-dot${s.live ? ' is-live' : ''}`} />
            <span className="nav-session-title">{s.title}</span>
            <span className="nav-session-worker">{s.worker}</span>
          </button>
        ))}
      </div>

      <div className="nav-section">
        <div className="nav-section-title">Previous conversations</div>
        {sidebarSessions.previous.map((s) => (
          <button key={s.id} type="button" className="nav-session" onClick={() => go('conversation')}>
            <span className="nav-session-title">{s.title}</span>
            <span className="nav-session-worker">{s.worker}</span>
          </button>
        ))}
      </div>
    </>
  )
}

const SIDEBAR_FOLDERS = 10
const SIDEBAR_PER_FOLDER = 5
const keyOf = (s: { provider: Provider; id: string }) => `${s.provider}:${s.id}`

export const SidebarGitGraph = memo(GitGraph)
export const SessionsNav = memo(
  function SessionsNav(props: Parameters<typeof RealSessionsNav>[0]) {
    return <RealSessionsNav {...props} />
  },
  (a, b) => a.project === b.project && a.current?.provider === b.current?.provider && a.current?.id === b.current?.id && a.current?.agent === b.current?.agent
)

function RealSessionsNav({ current, project }: { current?: { provider: Provider; id: string; agent?: string }; project?: string }) {
  const { sessions } = useSessions()
  const [showSubagents] = usePersistentState(SIDEBAR_SUBAGENTS, true)
  const working = new Map<string, ActiveSubagent[]>()
  for (const a of useActiveSubagents(showSubagents)) working.set(a.sessionId, [...(working.get(a.sessionId) ?? []), a])
  const [names] = usePersistentState<Record<string, string>>('sidebar.names', {})
  const listed = sessions.filter((s) => !s.archived)
  const [pins, setPins] = usePersistentState<string[]>('sidebar.pinned', [])
  const [seen, setSeen] = usePersistentState<Record<string, string>>('sidebar.seen', {})
  const [since] = useState(() => loadPersistent('sidebar.seenSince', '') || updatePersistent('sidebar.seenSince', '', new Date().toISOString()))
  const open = current && listed.find((s) => s.provider === current.provider && s.id === current.id)
  useEffect(() => {
    if (open && seen[keyOf(open)] !== open.updatedAt) setSeen((m) => ({ ...m, [keyOf(open)]: open.updatedAt }))
  }, [open?.provider, open?.id, open?.updatedAt])
  const [unread, setUnread] = usePersistentState<Record<string, { n: number; at: string }>>('sidebar.unread', {})
  useEffect(() => {
    const k = open && keyOf(open)
    const next = { ...unread }
    let changed = false
    if (k && next[k]) {
      delete next[k]
      changed = true
    }
    for (const s of listed) {
      const key = keyOf(s)
      if (key === k || !needsYou(s, seen[key], since) || next[key]?.at === s.updatedAt) continue
      next[key] = { n: (next[key]?.n ?? 0) + 1, at: s.updatedAt }
      changed = true
    }
    if (changed) setUnread(next)
  })
  const pinnedKeys = new Set(pins)
  const pinned = pins.flatMap((k) => listed.filter((s) => keyOf(s) === k))
  const folders = groupByFolder(listed.filter((s) => !pinnedKeys.has(keyOf(s)))).slice(0, SIDEBAR_FOLDERS)
  const [expanded, setExpanded] = usePersistentState<Record<string, boolean>>('sidebar.expanded', {})
  const [newFailed, setNewFailed] = useState<Record<string, string>>({})
  const newChatIn = (folder: string) =>
    window.neurath.call<string>('agent.createChat', folder).then(
      (id) => {
        setNewFailed((f) => ({ ...f, [folder]: '' }))
        requestOpenChat(id)
        toHarness()
      },
      (e: Error) => setNewFailed((f) => ({ ...f, [folder]: errorText(e) }))
    )
  const togglePin = (s: SessionSummary) => setPins((p) => (p.includes(keyOf(s)) ? p.filter((k) => k !== keyOf(s)) : [...p, keyOf(s)]))

  const foldersRef = useRef<HTMLDivElement>(null)
  useFlip(foldersRef, [...pinned, ...folders.flatMap((g) => g.sessions)].map(keyOf).join(' '), { duration: 'calc(var(--dur) * 0.9)' })
  const here = (s: SessionSummary) => current?.provider === s.provider && current.id === s.id
  const row = (s: SessionSummary, depth = 0) => {
    const isPinned = pinnedKeys.has(keyOf(s))
    const badge = !here(s) && unread[keyOf(s)]
    const title = names[sessionHash(s)] ?? s.title
    return [
      <div key={keyOf(s)} className="nav-chat-row" data-flip={keyOf(s)}>
        <a
          href={sessionHash(s)}
          className={`nav-chat${depth ? ' is-fork' : ''}${here(s) && !current?.agent ? ' is-active' : ''}`}
          style={depth ? ({ '--fork-depth': depth } as CSSProperties) : undefined}
          title={`${providerLabel(s.provider)} · ${s.id}${s.forkOf ? ` · forked from ${s.forkOf}` : ''}\nDrag into a chat area to open it in a split`}
          data-fork-of={s.forkOf}
          onDragStart={(e) => startChatDrag(e, { provider: s.provider, id: s.id, title, cwd: s.cwd ?? undefined })}
        >
          <ProviderIcon provider={s.provider} live={recentlyUpdated(s)} />
          <span className="nav-chat-title">{title}</span>
          {badge && (
            <span className="nav-chat-badge" aria-label={`${badge.n} finished since you looked`} title={`${badge.n} turn${badge.n === 1 ? '' : 's'} finished since you last opened it`}>
              {badge.n > 99 ? '99+' : badge.n}
            </span>
          )}
        </a>
        <button
          type="button"
          className={`icon-btn nav-chat-pin${isPinned ? ' is-pinned' : ''}`}
          aria-label={isPinned ? `Unpin ${s.title}` : `Pin ${s.title}`}
          aria-pressed={isPinned}
          title={isPinned ? 'Unpin' : 'Pin to the top'}
          onClick={() => togglePin(s)}
        >
          <Icon name="pin" size={13} />
        </button>
      </div>,
      ...(s.provider === 'claude-code' ? (working.get(s.id) ?? []) : []).map((a) => (
        <a
          key={`${keyOf(s)}/${a.agentId}`}
          href={agentHash({ kind: 'subagent', provider: 'claude-code', sessionId: a.sessionId, agentId: a.agentId })}
          className={`nav-chat is-fork nav-subagent${here(s) && current?.agent === a.agentId ? ' is-active' : ''}`}
          style={{ '--fork-depth': depth + a.depth } as CSSProperties}
          title={`${statusLabel(a.state)} · subagent of ${title}`}
          data-agent={a.agentId}
        >
          <span className="nav-subagent-dot" aria-label={statusLabel(a.state)} />
          <span className="nav-chat-title">{a.title}</span>
        </a>
      ))
    ]
  }

  return (
    <div className="nav-folders" ref={foldersRef}>
      <ProjectsNav current={project} />
      {pinned.length > 0 && (
        <section className="nav-folder nav-pinned" aria-label="Pinned">
          <div className="nav-folder-head">Pinned</div>
          {pinned.flatMap((s) => row(s))}
        </section>
      )}
      {folders.map((g) => {
        const key = g.folder ?? ''
        const all = expanded[key]
        const roots = withForks(g.sessions)
        const shown = all ? roots : roots.filter((r, i) => i < SIDEBAR_PER_FOLDER || r.rows.some(({ session }) => working.has(session.id)))
        const parent = parentPath(g.folder)
        return (
          <section key={key} className="nav-folder" data-folder={key}>
            <div className="nav-folder-head nav-folder-head-row" title={tildePath(g.folder)}>
              <span className="nav-folder-label">
                <span className="nav-folder-name">{g.name}</span>
                {parent && <span className="nav-folder-parent"> · {parent}</span>}
              </span>
              {g.folder && (
                <button type="button" className="icon-btn nav-folder-new" aria-label={`New chat in ${g.name}`} title={`New chat in ${tildePath(g.folder)}`} onClick={() => void newChatIn(g.folder!)}>
                  <Icon name="plus" size={14} />
                </button>
              )}
            </div>
            {newFailed[key] && (
              <p className="nav-folder-error small" role="alert">
                No new chat: {newFailed[key]}
              </p>
            )}
            {shown.flatMap((root) => root.rows).flatMap(({ session: s, depth }) => row(s, depth))}
            {roots.length > SIDEBAR_PER_FOLDER && (
              <button type="button" className="nav-folder-more" onClick={() => setExpanded((e) => ({ ...e, [key]: !all }))}>
                {all ? 'Show less' : `Show ${roots.length - shown.length} more`}
              </button>
            )}
          </section>
        )
      })}
    </div>
  )
}

const SidebarInboxList = memo(InboxList)
const boardOpen = () => loadPersistent<SidebarView>(SIDEBAR_VIEW_KEY, 'agents') === 'board'
const toggleBoard = () => {
  const leave = boardOpen() && onHome()
  updatePersistent<SidebarView>(SIDEBAR_VIEW_KEY, 'agents', leave ? 'agents' : 'board')
  if (!leave) goHome()
}
const openRow = (r: { id: string }) => {
  if (boardOpen()) updatePersistent<SidebarView>(SIDEBAR_VIEW_KEY, 'agents', 'agents')
  openAgent(r.id)
}
const ignoreWidth = () => undefined

export function BoardNav({ homeOpen, iconsOnly }: { homeOpen: boolean; iconsOnly: boolean }) {
  const [view] = usePersistentState<SidebarView>(SIDEBAR_VIEW_KEY, 'agents')
  const coordinators = useCoordinators()
  const on = homeOpen && view === 'board'
  useBoardShortcut(toggleBoard)
  return (
    <button
      type="button"
      className={`nav-item nav-board${on ? ' is-active' : ''}`}
      aria-label={iconsOnly ? 'Board' : undefined}
      aria-current={on ? 'page' : undefined}
      data-action="ui.openBoard"
      title={`Board: every project’s channels, tickets and members (${BOARD_SHORTCUT})`}
      onPointerEnter={() => warmBoards((coordinators ?? []).map((c) => c.id))}
      onClick={() => {
        updatePersistent<SidebarView>(SIDEBAR_VIEW_KEY, 'agents', 'board')
        goHome()
      }}
    >
      <Icon name="grid" />
      {!iconsOnly && <span>Board</span>}
    </button>
  )
}

export function SidebarAgentRail({ homeOpen }: { homeOpen: boolean }) {
  const inbox = useInbox()
  const centre = useCentre()
  const [pins] = usePersistentState<string[]>(PINS_KEY, [])
  const [grouped] = usePersistentState(GROUPED_KEY, false)
  const [foldedGroups] = usePersistentState<string[]>(FOLDED_KEY, [])
  const [moved] = usePersistentState<Record<string, string>>(GROUP_OF_KEY, {})
  const [groupPins] = usePersistentState<string[]>(GROUP_PINS_KEY, [])
  const [madeGroups] = usePersistentState<string[]>(GROUPS_KEY, [])
  const rows = (inbox?.rows ?? []).filter((r) => !r.archived)
  const [view] = usePersistentState<SidebarView>(SIDEBAR_VIEW_KEY, 'agents')
  if (!rows.length) return null
  const { parts } = arrangeRows(rows, pins, grouped, foldedWithArchived(foldedGroups, false), false, moved, groupPins, madeGroups)
  return (
    <div className="sb-rail" role="list" aria-label="Agents">
      {parts.map((p, i) => {
        if (p.kind === 'head') return i === 0 ? null : <span key={p.id} className="sb-rail-sep" role="separator" title={p.label} />
        const r = p.row
        const prev = parts[i - 1]
        const sep = prev?.kind === 'row' && prev.pinned && !p.pinned ? <span className="sb-rail-sep" role="separator" /> : null
        return [sep, (
        <button
          key={r.id}
          type="button"
          role="listitem"
          className={`sb-rail-agent is-${r.state}${homeOpen && view !== 'board' && r.id === centre ? ' is-active' : ''}`}
          title={`${r.name}${r.doing ? `: ${r.doing}` : ''}`}
          aria-label={`Open ${r.name}`}
          {...chatOpenProps(r.id)}
          onClick={() => openRow(r)}
        >
          <AgentAvatar agent={r} size={28} jarvis={r.kind === 'jarvis'} />
          {r.unread > 0 && <span className="sb-rail-dot" aria-label={`${r.unread} unread`} />}
        </button>
        )]
      })}
    </div>
  )
}

export function SidebarAgents({ onSide, homeOpen }: { onSide: (side: ListSide) => void; homeOpen: boolean }) {
  const inbox = useInbox()
  const centre = useCentre()
  const rows = inbox?.rows ?? []
  const selected = homeOpen ? (rows.find((r) => r.id === centre)?.id ?? '') : ''
  const [view] = usePersistentState<SidebarView>(SIDEBAR_VIEW_KEY, 'agents')
  const coordinators = useCoordinators()
  const [picked] = usePersistentState<string>(BOARD_CHANNEL_KEY, '')
  const shownBoard = boardChannel(coordinators ?? [], picked)
  useEffect(() => {
    if (view === 'board' || !shownBoard) return
    const keep = () => void keepBoardWarm(shownBoard)
    keep()
    return everyVisible(keep, BOARD_KEEP_WARM_MS)
  }, [view, shownBoard])
  return (
    <div className="sidebar-agents sb-swap" data-view={view}>
      <div className="sb-pane is-agents is-on">
        <SidebarInboxList inbox={inbox} selected={view === 'board' ? '' : selected} onSelect={openRow} side="sidebar" onSide={onSide} onWidth={ignoreWidth} />
      </div>
    </div>
  )
}

function ProjectsNav({ current }: { current?: string }) {
  const result = useProjects()
  const coordinators = useCoordinators() ?? []
  const [names] = usePersistentState<Record<string, string>>('sidebar.names', {})
  const [pins] = usePersistentState<Record<string, boolean>>('sidebar.projectPins', {})
  const [failed, setFailed] = useState('')
  const [legacyOpen, setLegacyOpen] = usePersistentState('sidebar.claudeProjectsOpen', false)
  const [projectsOpen, setProjectsOpen] = usePersistentState('sidebar.projectsOpen', true)
  const claude = result?.ok ? result.projects : []
  const open = (id: string) => {
    requestOpenChat(id)
    toHarness()
  }
  const create = () =>
    newCoordinatorProject().then(
      (id) => {
        setFailed('')
        if (id) open(id)
      },
      (e: Error) => setFailed(errorText(e))
    )
  return (
    <section className="nav-folder nav-projects" aria-label="Projects">
      <div className="nav-folder-head nav-folder-head-row" title={result?.ok ? `Your coordinators, then the Claude app’s projects as the claude-harness snapshot has them (${result.source})` : 'Your coordinators'}>
        <button type="button" className="nav-folder-label nav-projects-toggle" aria-expanded={projectsOpen} onClick={() => setProjectsOpen(!projectsOpen)} title={projectsOpen ? 'Fold Projects' : 'Unfold Projects'}>
          <span className="nav-legacy-caret" aria-hidden="true">›</span>
          <span>Projects</span>
          {!projectsOpen && <span className="nav-legacy-count">{coordinators.length + claude.length}</span>}
        </button>
        <button type="button" className="icon-btn nav-folder-new" aria-label="New project" title="New project: pick a folder, and a coordinator there routes everything you write to tasks" onClick={() => void create()}>
          <Icon name="plus" size={14} />
        </button>
      </div>
      {failed && (
        <p className="nav-folder-error small" role="alert">
          No new project: {failed}
        </p>
      )}
      {projectsOpen && coordinators.map((c) => (
        <button key={c.id} type="button" className="nav-chat nav-project nav-coordinator" onClick={() => open(c.id)} title={`${c.name}: a coordinator in ${tildePath(c.cwd)}, ${c.open} open task${c.open === 1 ? '' : 's'}${c.running ? `, ${c.running} working` : ''}`}>
          <ProjectMark project={c} />
          <span className="nav-chat-title">{c.name}</span>
          {c.needsYou > 0 && <span className="nav-unread" aria-label={`${c.needsYou} need you`} title={`${c.needsYou} task${c.needsYou === 1 ? '' : 's'} need you`} />}
        </button>
      ))}
      {projectsOpen && claude.length > 0 && (
        <button type="button" className="nav-legacy-toggle small" aria-expanded={legacyOpen} onClick={() => setLegacyOpen(!legacyOpen)} title="The Claude app’s own projects. Kept read-only here; new work goes to the coordinators above.">
          <span className="nav-legacy-caret" aria-hidden="true">›</span>
          <span>Claude app projects</span>
          <span className="nav-legacy-count">{claude.length}</span>
        </button>
      )}
      {projectsOpen && legacyOpen && [...claude].sort((a, b) => Number(pins[projectHash(b.id)] ?? b.pinned !== null) - Number(pins[projectHash(a.id)] ?? a.pinned !== null)).map((p) => (
        <a key={p.id} data-pinned={pins[projectHash(p.id)] ?? p.pinned !== null} href={projectHash(p.id)} className={`nav-chat nav-project${current === p.id ? ' is-active' : ''}`} title={`${p.name}: ${p.sessions.length} thread${p.sessions.length === 1 ? '' : 's'} on this Mac`}>
          <ProjectMark project={p} />
          <span className="nav-chat-title">{names[projectHash(p.id)] ?? p.name}</span>
          {p.hasUnread && <span className="nav-unread" aria-label="Unread" title="Unread in the Claude app" />}
        </a>
      ))}
    </section>
  )
}

function parentPath(cwd: string | null): string {
  if (!cwd) return ''
  const parent = cwd.replace(/\/[^/]+\/?$/, '')
  if (/^\/Users\/?$/.test(parent) || parent === '') return ''
  return tildePath(parent)
}
