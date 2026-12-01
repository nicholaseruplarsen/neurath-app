import { useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { ContextMenu } from '@/components/ContextMenu'
import { ProjectMark } from '@/components/ProjectMark'
import { type MenuItem } from '@/data/menu'
import { usePersistentState } from '@/data/persist'
import { useProjects } from '@/data/projects'
import { channelSections, serverEntry, serverNeeds, serverOf } from '@/data/board-channel'
import { BOARD_TOPIC_KEY, TOPICS, pickServer, pickTopic, topicCount, topicOf } from '@/data/board-topics'
import { nameHue } from '../../../shared/inbox'
import type { CoordinatorProject } from '../../../shared/coordinator'

function walkKeys(e: ReactKeyboardEvent<HTMLElement>, ids: string[], pick: (id: string) => void) {
  const id = (e.target as HTMLElement).closest<HTMLElement>('[role="option"]')?.dataset.id
  if (!id) return
  const at = ids.indexOf(id)
  let to = -1
  if (e.key === 'ArrowDown') to = Math.min(ids.length - 1, at + 1)
  else if (e.key === 'ArrowUp') to = Math.max(0, at - 1)
  else if (e.key === 'Home') to = 0
  else if (e.key === 'End') to = ids.length - 1
  else return
  e.preventDefault()
  const next = ids[to]
  if (!next) return
  pick(next)
  const list = e.currentTarget
  requestAnimationFrame(() => list.querySelector<HTMLElement>(`[role="option"][data-id="${CSS.escape(next)}"]`)?.focus())
}

export function BoardServers({ list, channel }: { list: CoordinatorProject[]; channel: string }) {
  return <ProjectTree list={list} channel={channel} />
}

export function ServerTiles({ list, channel, size = 36 }: { list: CoordinatorProject[]; channel: string; size?: number }) {
  const projects = useProjects(false)
  const sections = channelSections(list, projects?.ok ? projects.projects : [])
  const server = serverOf(sections, channel)
  const pick = (key: string) => {
    const s = sections.find((x) => x.key === key)
    if (s) pickServer(serverEntry(s))
  }
  return (
    <div className="bd-servers" role="listbox" aria-label="Projects" onKeyDown={(e) => walkKeys(e, sections.map((s) => s.key), pick)}>
      {sections.map((s) => {
        const on = s.key === server?.key
        const need = serverNeeds(s)
        return (
          <button key={s.key} type="button" role="option" aria-selected={on} aria-label={s.name} className={`bd-server${on ? ' is-selected' : ''}`} data-id={s.key} data-action="ui.set" tabIndex={on ? 0 : -1} style={{ '--tile-h': nameHue(s.name), '--tile': `${size}px` } as CSSProperties} title={`${s.name}: ${s.channels.length} board${s.channels.length === 1 ? '' : 's'}${need ? ` · ${need} need you` : ''}`} onClick={() => pick(s.key)}>
            <span className="bd-server-pill" aria-hidden />
            <span className="bd-server-tile">
              <ProjectMark project={s} size={Math.round(size * 0.6)} />
            </span>
            {need > 0 && <span className="bd-rail-badge bd-server-badge">{need}</span>}
          </button>
        )
      })}
    </div>
  )
}

function ProjectTree({ list, channel }: { list: CoordinatorProject[]; channel: string }) {
  const projects = useProjects(false)
  const sections = channelSections(list, projects?.ok ? projects.projects : [])
  const server = serverOf(sections, channel)
  return (
    <ul className="bd-servers is-named bd-tree" aria-label="Projects">
      {sections.map((s) => {
        const on = s.key === server?.key
        const need = serverNeeds(s)
        return (
          <li key={s.key} className="bd-tree-item">
            <button type="button" aria-expanded={on} className={`bd-server${on ? ' is-selected' : ''}`} data-id={s.key} data-action="ui.set" style={{ '--tile-h': nameHue(s.name), '--tile': '22px' } as CSSProperties} title={`${s.name}: ${s.channels.length} board${s.channels.length === 1 ? '' : 's'}${need ? ` · ${need} need you` : ''}`} onClick={() => pickServer(serverEntry(s))}>
              <span className="bd-server-tile">
                <ProjectMark project={s} size={13} />
              </span>
              <span className="bd-server-name">{s.name}</span>
              {need > 0 && <span className="bd-rail-badge bd-server-badge">{need}</span>}
            </button>
            {on && <ChannelList list={list} channel={channel} />}
          </li>
        )
      })}
    </ul>
  )
}

export function ChannelList({ list, channel }: { list: CoordinatorProject[]; channel: string }) {
  const [menuAt, setMenuAt] = useState<{ x: number; y: number; t: string } | null>(null)
  const [topicRaw] = usePersistentState<string>(BOARD_TOPIC_KEY, 'general')
  const topic = topicOf(topicRaw)
  const projects = useProjects(false)
  const server = serverOf(channelSections(list, projects?.ok ? projects.projects : []), channel)
  const chans = server?.channels ?? []
  const menu = (t: string): MenuItem[] => [
    { label: 'Open Channel', action: 'ui.set', run: () => pickTopic(topicOf(t)) },
    { label: 'Copy Channel Name', action: 'local', run: () => navigator.clipboard.writeText(`#${t}`) }
  ]
  return (
    <div className="bd-chans is-tree">
      <ContextMenu at={menuAt} onClose={() => setMenuAt(null)} label={menuAt ? `#${menuAt.t}` : 'Channel'} items={menuAt ? menu(menuAt.t) : []} />
      <ul className="bd-sec-list" role="listbox" aria-label={`${server?.name ?? 'Board'} channels`} onKeyDown={(e) => walkKeys(e, TOPICS.map((t) => t.key), (k) => pickTopic(topicOf(k)))}>
        {TOPICS.map((t) => {
          const n = topicCount(t.key, chans)
          return (
            <li key={t.key} role="presentation">
              <button
                type="button"
                role="option"
                aria-selected={t.key === topic}
                className={`bd-rail-item${t.key === topic ? ' is-selected' : ''}`}
                data-id={t.key}
                data-action="ui.set"
                tabIndex={t.key === topic ? 0 : -1}
                title={`#${t.key}: ${t.about}`}
                onClick={() => pickTopic(t.key)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setMenuAt({ x: e.clientX, y: e.clientY, t: t.key })
                }}
              >
                <span className="bd-hash" aria-hidden>
                  #
                </span>
                <span className="bd-rail-name">{t.key}</span>
                {t.key === 'needs-you' ? n > 0 && <span className="bd-rail-badge">{n}</span> : <span className="bd-rail-n">{n || ''}</span>}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
