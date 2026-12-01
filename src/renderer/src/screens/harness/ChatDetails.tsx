import { useAgentProfile } from '@/data/agent-profile'
import { useAgentNotes } from '@/data/agent-notes'
import { Icon } from '@/components/icons'
import { ChatChip } from '@/components/ChatChip'
import { useTasks } from '@/data/tasks'

const bullets = (text: string | undefined, max: number) =>
  (text ?? '')
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)]|#+)\s*/, '').trim())
    .filter(Boolean)
    .slice(0, max)

export function DetailsToggle({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  return (
    <button
      type="button"
      className={`icon-btn hxl-details-toggle no-drag${open ? ' is-open' : ''}`}
      aria-expanded={open}
      aria-controls="hxl-chat-details"
      aria-label={open ? 'Hide the agent’s details' : 'Show the agent’s details'}
      title={open ? 'Hide the agent’s goal, progress and task' : 'Show the agent’s goal, progress and task'}
      data-action="local"
      onClick={() => setOpen(!open)}
    >
      <Icon name="chevronRight" size={12} />
    </button>
  )
}

export function ChatDetails({ id }: { id: string }) {
  const { value: p } = useAgentProfile(id, 3, false)
  const { value: notes } = useAgentNotes(id, false)
  const { value: tasks } = useTasks(p?.kind === 'orchestrator' ? id : null)
  const open = (tasks ?? []).filter((t) => t.state !== 'closed').slice(0, 8)
  if (!p) return <div id="hxl-chat-details" className="hxl-chat-details muted small">Reading its profile…</div>
  const goal = bullets(notes?.sections.goal?.text, 3)
  const progress = bullets(notes?.sections.progress?.text, 3)
  const rows: [string, string][] = [
    ...goal.map((g): [string, string] => ['Goal', g]),
    ...(p.task && !goal.length ? [['Task', p.task.title] as [string, string]] : []),
    ...progress.map((g): [string, string] => ['Progress', g])
  ]
  return (
    <ul id="hxl-chat-details" className="hxl-chat-details small">
      {rows.length ? rows.map(([k, v], i) => (
        <li key={i} title={v}>
          <span className="hxl-cd-key">{k}</span> {v}
        </li>
      )) : !open.length && <li className="muted">No goal or progress noted yet: its profile page can add them.</li>}
      {open.map((t) => (
        <li key={t.id} className="hxl-cd-task" title={t.title}>
          <ChatChip id={t.id} /> {t.title}
        </li>
      ))}
    </ul>
  )
}
