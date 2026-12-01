import { chatOpenProps } from '@/data/chat-open'
import { AgentAvatar } from '@/components/AgentAvatar'
import type { InboxRow } from '@/data/inbox'
import { openAgent } from '@/data/home'
import '@/styles/owned-strip.css'

const STATE: Record<string, string> = { working: 'Working', needs_you: 'Needs you', idle: 'Idle', done: 'Done' }
const FIT = 8

export function OwnedStrip({ owner, owned }: { owner: InboxRow; owned: InboxRow[] }) {
  if (!owned.length) return null
  const shown = owned.slice(0, FIT)
  const rest = owned.slice(FIT)
  return (
    <div className="os">
      <span className="os-count" title={`${owner.name} owns ${owned.length} agent${owned.length === 1 ? '' : 's'}`}>{owned.length}</span>
      <span className="os-dots">
        {shown.map((r) => (
          <button key={r.id} type="button" className="os-dot" data-state={r.state} title={`${r.name}${r.role ? ` (${r.role})` : ''}\n${STATE[r.state] ?? r.state}${r.doing ? ` · ${r.doing}` : ''}`} aria-label={`Open ${r.name}’s chat, ${STATE[r.state] ?? r.state}`} onClick={() => openAgent(r.id)} {...chatOpenProps(r.id)}>
            <AgentAvatar agent={r} size={18} jarvis={false} id={r.id} nested />
            {(r.state === 'working' || r.state === 'needs_you') && <span className="os-state" data-state={r.state} />}
          </button>
        ))}
        {rest.length > 0 && <span className="os-more" title={rest.map((r) => `${r.name}: ${STATE[r.state] ?? r.state}`).join('\n')}>…</span>}
      </span>
    </div>
  )
}
