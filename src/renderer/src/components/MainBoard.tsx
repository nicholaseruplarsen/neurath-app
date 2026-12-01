import { useCallback, useRef, useState, type CSSProperties } from 'react'
import { BoardThread } from '@/components/BoardThread'
import { HolderAvatar } from '@/components/BoardParts'
import { AgentAvatar } from '@/components/AgentAvatar'
import { MemberCard } from '@/components/MemberCard'
import { Icon } from '@/components/icons'
import { BoardFeed } from '@/components/SidebarBoard'
import { BoardServers } from '@/components/BoardServers'
import { usePersistentState } from '@/data/persist'
import { useCoordinators } from '@/data/tasks'
import { useInbox } from '@/data/inbox'
import { useProjects } from '@/data/projects'
import { BOARD_CHANNEL_KEY, BOARD_SHORTCUT, BOARD_THREAD_KEY, boardChannel, useBoardViews } from '@/data/board'
import { channelSections, serverOf } from '@/data/board-channel'
import { BOARD_CHAT_KEY, BOARD_TOPIC_KEY, TOPICS, closeBoardChat, splitThread, topicOf } from '@/data/board-topics'
import { BOARD_MEMBERS_KEY, channelMembers } from '@/data/board-members'

export function MainBoard({ grid, onGrid, gridDown }: { grid: boolean; onGrid: () => void; gridDown?: () => void }) {
  const coordinators = useCoordinators()
  const projects = useProjects(false)
  const [picked] = usePersistentState<string>(BOARD_CHANNEL_KEY, '')
  const [topicRaw] = usePersistentState<string>(BOARD_TOPIC_KEY, 'general')
  const [thread, setThread] = usePersistentState<string>(BOARD_THREAD_KEY, '')
  const [members, setMembers] = usePersistentState<boolean>(BOARD_MEMBERS_KEY, true)
  const [chat] = usePersistentState<string>(BOARD_CHAT_KEY, '')
  const list = coordinators ?? []
  const lead = boardChannel(list, picked)
  const server = serverOf(channelSections(list, projects?.ok ? projects.projects : []), lead)
  const boards = server?.channels.map((c) => c.id) ?? []
  const topic = topicOf(topicRaw)
  const about = TOPICS.find((t) => t.key === topic)?.about ?? ''
  const open = splitThread(thread, lead)
  const feedRef = useRef<HTMLOListElement>(null)
  const closeThread = () => {
    const id = thread
    setThread('')
    requestAnimationFrame(() => feedRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)?.focus())
  }
  if (chat)
    return (
      <section className={`bdm is-chat bd${members && boards.length > 0 ? ' has-members' : ''}`} aria-label="Board">
        <header className="bdm-head">
          <button type="button" className="btn btn-ghost bdm-back" data-action="ui.set" title={`Close the chat and show #${topic} again`} onClick={closeBoardChat}>
            <Icon name="arrowLeft" size={13} />
            <span className="bd-hash">#</span>
            {topic}
          </button>
          {server && <span className="bdm-meta small muted">{server.name}</span>}
        </header>
        {members && boards.length > 0 && <MemberList leads={boards} />}
      </section>
    )
  return (
    <section className="bdm" aria-label="Board">
      <nav className="bdm-tree bd" aria-label="Projects and channels">
        <header className="bdm-head">
          <span className="bdm-title">Projects</span>
        </header>
        {!coordinators ? (
          <p className="ib-empty muted small">Reading the boards…</p>
        ) : !list.length ? (
          <p className="ib-empty muted small">No boards yet. A project’s coordinator keeps one; make a project under Projects.</p>
        ) : (
          <BoardServers list={list} channel={lead} />
        )}
      </nav>
      <div className="bdm-stream bd">
        <header className="bdm-head">
          <span className="bdm-title">
            <span className="bd-hash">#</span>
            {topic}
          </span>
          {server && <span className="bdm-meta small muted">{server.name} · {about}</span>}
          <span className="bdm-head-end">
            <span className="bdm-hint small muted">{BOARD_SHORTCUT} back to your chat</span>
            <button type="button" className={`icon-btn${members && !open ? ' is-on' : ''}`} data-action="ui.set" aria-pressed={members && !open} aria-label="Member list" title={open ? 'Close the thread to see the members' : members ? 'Hide the member list' : 'Show the member list'} disabled={!!open} onClick={() => setMembers(!members)}>
              <Icon name="agents" size={15} />
            </button>
            <button type="button" className={`icon-btn${grid ? ' is-on' : ''}`} data-action="ui.showGrid" aria-label="Side pane" aria-pressed={grid} title={grid ? 'Hide the side pane' : 'Show the side pane: sessions, board, diagram, code, speed, stats, DEVBOX and history'} onPointerDown={gridDown} onClick={onGrid}>
              <Icon name="overview" size={15} />
            </button>
          </span>
        </header>
        {!coordinators ? (
          <p className="ib-empty muted small">Reading the boards…</p>
        ) : !lead ? (
          <p className="ib-empty muted small">No boards yet: make a project under Projects.</p>
        ) : (
          <BoardFeed key={`${server?.key}:${topic}`} boards={boards} lead={lead} topic={topic} feedRef={feedRef} onOpen={(id) => setThread(id === thread ? '' : id)} />
        )}
      </div>
      {open ? (
        <aside className="bdm-thread bd">
          <BoardThread channel={open.board} ticket={open.ticket} onBack={closeThread} />
        </aside>
      ) : (
        members && boards.length > 0 && <MemberList leads={boards} />
      )}
    </section>
  )
}

function MemberList({ leads }: { leads: string[] }) {
  const { value } = useBoardViews(leads)
  const rows = useInbox()?.rows ?? []
  const groups = channelMembers(leads, rows, value ?? [])
  const [card, setCard] = useState<{ id: string; el: HTMLElement } | null>(null)
  const close = useCallback(() => setCard(null), [])
  const shown = card ? groups.flatMap((g) => g.members.map((m) => ({ m, g }))).find((x) => x.m.id === card.id) : undefined
  return (
    <aside className="bdm-members" aria-label="Members">
      {shown && card && <MemberCard member={shown.m} role={shown.g.role} hue={shown.g.hue} anchor={card.el} onClose={close} />}
      {groups.map((g) => (
        <section key={g.role} className="bdm-role" style={{ '--role-h': g.hue } as CSSProperties}>
          <h3 className="bdm-role-head">
            {g.role} — {g.members.length}
          </h3>
          <ul className="bdm-role-list">
            {g.members.map((m) => (
              <li key={m.id}>
                <button type="button" className={`bdm-member${m.live ? ' is-live' : ''}${m.row ? '' : ' is-gone'}${card?.id === m.id ? ' is-open' : ''}`} data-action="ui.openProfile" aria-haspopup="dialog" aria-expanded={card?.id === m.id} title={`${m.name}: ${m.row ? 'profile card' : 'chat closed'}${m.doing ? ` · ${m.doing}` : ''}`} onClick={(e) => setCard(card?.id === m.id ? null : { id: m.id, el: e.currentTarget })}>
                  <span className="bdm-member-avatar">
                    {m.row ? <AgentAvatar agent={m.row} size={30} jarvis={m.row.kind === 'jarvis'} /> : <HolderAvatar holder={m.holder ?? { id: m.id, name: m.name, harness: 'claude' }} chat={null} rows={[]} size={30} />}
                    {m.row && <span className={`bdm-member-dot is-${m.row.state}`} aria-hidden />}
                  </span>
                  <span className="bdm-member-text">
                    <span className="bdm-member-name">{m.name}</span>
                    {m.doing && <span className="bdm-member-doing">{m.doing}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!groups.length && <p className="ib-empty muted small">{value ? 'No one on these boards yet.' : 'Reading the members…'}</p>}
    </aside>
  )
}
