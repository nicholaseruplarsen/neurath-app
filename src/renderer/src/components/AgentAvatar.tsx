import type { CSSProperties, ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { useAgentName, type AgentName } from '@/data/inbox'
import { useAgentIconUrl, useMyPicture } from '@/data/avatars'
import { profileClick } from '@/data/agent-profile'
import { nameWithModel, personOf } from '../../../shared/inbox'

export function AgentAvatar({ agent, size = 28, jarvis = false, id, nested = false }: { agent: AgentName; size?: number; jarvis?: boolean; id?: string | null; nested?: boolean }) {
  const url = useAgentIconUrl(agent.name)
  const avatar = url ? (
    <span className="ag-avatar is-icon" style={{ '--ag-size': `${size}px`, width: size, height: size, borderRadius: '50%', overflow: 'hidden' } as CSSProperties} aria-hidden>
      <img src={url} alt="" draggable={false} style={{ width: size, height: size, objectFit: 'cover', transform: 'scale(1.16)' }} />
    </span>
  ) : (
    <span className={`ag-avatar${jarvis ? ' is-jarvis' : ''}`} style={{ '--ag-hue': agent.hue, '--ag-size': `${size}px` } as CSSProperties} aria-hidden>
      {jarvis ? <Icon name="sparkle" size={Math.round(size * 0.5)} /> : agent.name.slice(0, 1).toUpperCase()}
    </span>
  )
  return id ? <ProfileLink id={id} name={agent.name} className="ag-avatar-link" nested={nested}>{avatar}</ProfileLink> : avatar
}

export function ProfileLink({ id, name, className, nested = false, children }: { id: string; name: string; className?: string; nested?: boolean; children: ReactNode }) {
  return (
    <span className={`ag-link${className ? ` ${className}` : ''}`} role={nested ? undefined : 'link'} tabIndex={nested ? undefined : 0} title={`${name}: open its profile`} aria-label={nested ? undefined : `${name}’s profile`} onClick={profileClick(id)} onKeyDown={nested ? undefined : (e) => e.key === 'Enter' && profileClick(id)(e)}>
      {children}
    </span>
  )
}

export function MyAvatar({ size, fallback = null }: { size: number; fallback?: ReactNode }) {
  const url = useMyPicture()
  if (!url) return <>{fallback}</>
  return (
    <span className="ag-avatar is-icon" style={{ width: size, height: size, borderRadius: '50%', overflow: 'hidden', flex: 'none' }} aria-hidden>
      <img src={url} alt="" draggable={false} style={{ width: size, height: size, objectFit: 'cover' }} />
    </span>
  )
}

export function AgentIcon({ name, size }: { name: string; size: number }) {
  const url = useAgentIconUrl(name)
  if (!url) return null
  return (
    <span className="ag-avatar is-icon" style={{ width: size, height: size, borderRadius: '50%', overflow: 'hidden', flex: 'none' }} aria-hidden>
      <img src={url} alt="" draggable={false} style={{ width: size, height: size, objectFit: 'cover', transform: 'scale(1.16)' }} />
    </span>
  )
}

export function AgentTag({ id, className }: { id: string | null | undefined; className?: string }) {
  const agent = useAgentName(id)
  if (!agent) return null
  return (
    <span
      className={`ag-tag ag-link${className ? ` ${className}` : ''}`}
      role="link"
      tabIndex={0}
      onClick={profileClick(id)}
      onKeyDown={(e) => e.key === 'Enter' && profileClick(id)(e)}
      title={`${nameWithModel(agent)}${personOf(agent.name) ? `, after ${personOf(agent.name)}` : ''}: open its profile`}
    >
      <AgentAvatar agent={agent} size={14} jarvis={agent.name === 'Jarvis'} />
      <span className="ag-name">{agent.name}</span>
      {agent.model && <span className="ag-model">({agent.model})</span>}
    </span>
  )
}
