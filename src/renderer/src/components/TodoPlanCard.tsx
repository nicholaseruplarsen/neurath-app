import { useMemo } from 'react'
import type { SessionItem } from '../../../shared/sessions'
import { latestPlan, type TodoPlan, type TodoStatus } from '../../../shared/todo-plan'

export function SessionPlan({ items, running = false }: { items: SessionItem[]; running?: boolean }) {
  const plan = useMemo(() => latestPlan(items), [items])
  if (!plan || (!running && plan.steps.every((s) => s.status === 'completed'))) return null
  return <TodoPlanCard plan={plan} />
}

const LABEL: Record<TodoStatus, string> = { completed: 'Done', in_progress: 'In progress', pending: 'Not started' }

function Mark({ status }: { status: TodoStatus }) {
  return (
    <svg className={`tpc-mark tpc-${status}`} width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeDasharray={status === 'pending' ? '2.4 2' : undefined} />
      {status === 'completed' && <path d="M5 8.2l2 2 4-4.2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />}
      {status === 'in_progress' && [5.2, 8, 10.8].map((x) => <circle key={x} cx={x} cy="8" r="0.9" fill="currentColor" />)}
    </svg>
  )
}

export function TodoPlanCard({ plan }: { plan: TodoPlan }) {
  const done = plan.steps.filter((s) => s.status === 'completed').length
  return (
    <section className="tpc" aria-label="Plan">
      <header className="tpc-head">
        <span>{plan.stale ? 'Plan from before your last message' : 'Plan'}</span>
        <span className="tpc-count">{done}/{plan.steps.length}</span>
      </header>
      <ol className="tpc-steps">
        {plan.steps.map((s) => (
          <li key={s.id} className={`tpc-step tpc-${s.status}`} title={LABEL[s.status]}>
            <Mark status={s.status} />
            <span className="tpc-text">{s.status === 'in_progress' && s.active ? s.active : s.text}</span>
            <span className="sr-only">, {LABEL[s.status]}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}
