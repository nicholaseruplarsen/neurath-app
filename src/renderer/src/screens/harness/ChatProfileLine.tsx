import { profileClick, useAgentProfile } from '@/data/agent-profile'
import { useAgentNotes } from '@/data/agent-notes'
import { useChatSubtitle } from '@/data/chat-subtitle'
import { useTierRole } from '@/data/tier-roles'

const oneLine = (s: string) => s.replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim()

export function ChatProfileLine({ id }: { id: string }) {
  const { value: p } = useAgentProfile(id, 3, false)
  const { value: notes } = useAgentNotes(id, false)
  const doing = useChatSubtitle(id)
  const tierRole = useTierRole()
  if (!p) return null
  const goal = notes?.sections.goal?.text.trim() || p.task?.title || null
  const lead = p.coordinator ?? null
  const about = doing && oneLine(doing) !== oneLine(p.task?.title ?? '') ? oneLine(doing) : null
  const role = tierRole({ id: p.id, name: p.name, role: p.kind === 'orchestrator' && p.chat.scope && p.role === 'SWE' ? 'Lead' : p.role })
  const owner = p.owner && p.owner.toLowerCase() !== p.name.toLowerCase() ? p.owner : null
  const open = profileClick(p.id)
  return (
    <span className="hxl-profile-line small">
      <span className="hxl-pl-item hxl-pl-role ag-link" role="link" tabIndex={0} title={`${p.name}: ${role}. Open its profile`} onClick={open} onKeyDown={(e) => e.key === 'Enter' && open(e)}>
        {role}
      </span>
      {lead && (
        <span className="hxl-pl-item ag-link" role="link" tabIndex={0} title={`Started by ${lead.name}: open its profile`} onClick={profileClick(lead.id)} onKeyDown={(e) => e.key === 'Enter' && profileClick(lead.id)(e)}>
          lead {lead.name}
        </span>
      )}
      {!lead && owner && <span className="hxl-pl-item" title={`Owner: ${owner}`}>{owner}</span>}
      {about && (
        <span className="hxl-pl-item hxl-pl-goal" title={[doing, goal && `Goal: ${goal}`].filter(Boolean).join('\n\n')}>
          {about}
        </span>
      )}
    </span>
  )
}
