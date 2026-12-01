import { useState, type CSSProperties } from 'react'
import { usePolled } from '@/data/polled'
import { cleanError } from '@/data/new-agent'
import { nameHue } from '../../../shared/inbox'
import type { GroupView } from '../../../shared/group-chat'
import '@/styles/new-agent.css'

export function GroupStrip({ chat }: { chat: string }) {
  const g = usePolled(`groups.view:${chat}`, () => window.neurath.call<GroupView | null>('groups.view', chat), 2500, false)
  const [skipping, setSkipping] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const v = g.value
  if (!v) return g.error ? <span className="group-strip small icon-picker-error" title={g.error}>Couldn’t read the group</span> : null
  const skip = () => {
    setSkipping(true)
    setError(null)
    window.neurath
      .call('groups.skip', chat)
      .then(() => g.reload(), (e: Error) => setError(cleanError(e)))
      .finally(() => setSkipping(false))
  }
  return (
    <span className="group-strip small" aria-live="polite">
      {v.members.map((m) => (
        <span key={m.id} className={`group-strip-member${v.waitingOn === m.name ? ' is-answering' : ''}${m.missing ? ' is-missing' : ''}`} style={{ '--ag-hue': nameHue(m.name) } as CSSProperties} title={m.missing ? `${m.name} is archived or gone; it is skipped` : `${m.name}${m.model ? `, ${m.model}` : ''}${v.waitingOn === m.name ? ', answering now' : v.queued.includes(m.name) ? ', answers after' : ''}`}>
          {m.name}
        </span>
      ))}
      <span className="muted group-strip-now">{v.waitingOn ? `${v.waitingOn} is answering${v.queued.length ? `, then ${v.queued.join(', ')}` : ''}` : 'All answered'}</span>
      {v.waitingOn && (
        <button type="button" className="btn btn-ghost btn-sm" disabled={skipping} title={skipping ? 'Skipping…' : `Skip ${v.waitingOn}’s turn and ask the next one`} onClick={skip}>
          Skip
        </button>
      )}
      {error && <span className="icon-picker-error" role="alert">{error}</span>}
    </span>
  )
}
