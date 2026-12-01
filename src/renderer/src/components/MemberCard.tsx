import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { AgentAvatar } from '@/components/AgentAvatar'
import { HolderAvatar } from '@/components/BoardParts'
import { Icon } from '@/components/icons'
import { useAgentProfile, openProfile } from '@/data/agent-profile'
import { chatOpenProps } from '@/data/chat-open'
import { relativeTime } from '@/data/sessions'
import { CARD_W, STATE_LABEL, cardSpot, type Member } from '@/data/board-members'
import { chatFromBoard } from '@/data/board-topics'

export function MemberCard({ member, role, hue, anchor, onClose }: { member: Member; role: string; hue: number; anchor: HTMLElement; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [spot, setSpot] = useState<{ left: number; top: number } | null>(null)
  const { value: p, error } = useAgentProfile(member.row ? member.id : '', 1, false)
  const row = member.row
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect()
    setSpot(cardSpot({ left: r.left, top: r.top }, { w: window.innerWidth, h: window.innerHeight }, ref.current?.offsetHeight ?? 320))
  }, [anchor, p])
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('.bdc-open, .bdc-close')?.focus()
    const down = (e: PointerEvent) => {
      if (ref.current?.contains(e.target as Node) || anchor.contains(e.target as Node)) return
      onClose()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
      anchor.focus()
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [anchor, onClose])
  const last = p?.recent[0]
  const task = p?.task
  const lead = p?.coordinator && p.coordinator.id !== member.id ? p.coordinator.name : null
  const where = p?.chat.cwd ? p.chat.cwd.split('/').filter(Boolean).pop() : null
  return (
    <div ref={ref} className="bdc" role="dialog" aria-label={`${member.name}’s profile`} style={{ '--role-h': hue, width: CARD_W, left: spot?.left ?? -9999, top: spot?.top ?? 0 } as CSSProperties}>
      <div className="bdc-banner" aria-hidden />
      <button type="button" className="icon-btn bdc-close" aria-label="Close the profile card" title="Close (Esc)" onClick={onClose}>
        <Icon name="close" size={13} />
      </button>
      <div className="bdc-avatar">
        {row ? <AgentAvatar agent={row} size={72} jarvis={row.kind === 'jarvis'} /> : <HolderAvatar holder={member.holder} chat={null} rows={[]} size={72} />}
        {row && <span className={`bdc-dot is-${row.state}`} title={STATE_LABEL[row.state]} aria-label={STATE_LABEL[row.state]} />}
      </div>
      <div className="bdc-body">
        <h2 className="bdc-name">{member.name}</h2>
        <div className="bdc-tags">
          <span className="bdc-role">{role}</span>
          {p?.model && <span className="bdc-tag">{p.model}</span>}
          {row && <span className="bdc-tag">{STATE_LABEL[row.state]}</span>}
          {!row && member.holder && <span className="bdc-tag">{member.holder.harness}</span>}
        </div>
        {member.doing && member.doing !== task?.title && <p className="bdc-doing">{member.doing}</p>}
        <dl className="bdc-facts">
          {lead && (
            <>
              <dt>Lead</dt>
              <dd>{lead}</dd>
            </>
          )}
          {task && (
            <>
              <dt>Task</dt>
              <dd title={task.title}>{task.title}</dd>
            </>
          )}
          {where && (
            <>
              <dt>Folder</dt>
              <dd title={p?.chat.cwd ?? ''}>
                {where}
                {p?.chat.host ? ` · ${p.chat.host}` : ''}
              </dd>
            </>
          )}
          {p && (
            <>
              <dt>Opened</dt>
              <dd>{relativeTime(p.chat.lastOpenedAt)}</dd>
            </>
          )}
        </dl>
        {last && (
          <div className="bdc-last">
            <span className="bdc-last-head">
              Last message · {relativeTime(last.at)}
            </span>
            <p>{last.text}</p>
          </div>
        )}
        {!row && <p className="bdc-note">This chat is closed, so there is no chat to open.</p>}
        {row && !p && <p className="bdc-note">{error ? `Couldn’t read the profile: ${error}` : 'Reading the profile…'}</p>}
        <div className="bdc-actions">
          <button type="button" className="btn btn-primary bdc-open" data-action="ui.openAgent" {...chatOpenProps(row ? member.id : null)} disabled={!row} title={row ? `Open ${member.name}’s chat` : `${member.name}’s chat is closed`} onClick={() => chatFromBoard(member.id)}>
            Open chat
          </button>
          <button type="button" className="btn" data-action="ui.openProfile" disabled={!row} title={row ? `Open ${member.name}’s full profile page` : 'No profile: the chat is closed'} onClick={() => openProfile(member.id)}>
            Full profile
          </button>
        </div>
      </div>
    </div>
  )
}
