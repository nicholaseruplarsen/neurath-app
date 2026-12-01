import { useEffect, useState, type ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { usePersistentState } from '@/data/persist'
import { useRevealIn } from '@/data/reveal'
import type { NextStep, Plan, PlanStep } from '@/data/plan'
import { plainError } from '@/data/floating-chat'

export function PlanCard<T>({
  plan,
  memoryKey,
  working,
  indexOf,
  renderRow
}: {
  plan: Plan<T>
  memoryKey: string
  working: boolean
  indexOf: (row: T) => number | undefined
  renderRow: (row: T) => ReactNode
}) {
  const done = plan.steps.filter((s) => s.status === 'completed').length
  return (
    <section className="plan-card" aria-label="Tasks" data-working={working || undefined}>
      <div className="plan-head">
        <span className="plan-title">Tasks</span>
        <span className="plan-count">
          {done} of {plan.steps.length} done
        </span>
      </div>
      <ol className="plan-steps">
        {plan.steps.map((step, i) => (
          <Step key={i} step={step} memoryKey={`${memoryKey}.${i}`} working={working} indices={step.rows.map(indexOf).filter((n): n is number => n !== undefined)}>
            {step.rows.map(renderRow)}
          </Step>
        ))}
      </ol>
    </section>
  )
}

const STATUS_LABEL = { pending: 'Pending', in_progress: 'In progress', completed: 'Completed' } as const

function Step<T>({ step, memoryKey, working, indices, children }: { step: PlanStep<T>; memoryKey: string; working: boolean; indices: number[]; children: ReactNode }) {
  const [open, setOpen] = usePersistentState(`plan-step.${memoryKey}.open`, false)
  const [opening, setOpening] = useState(false)
  const reveal = useRevealIn(indices)
  useEffect(() => {
    if (reveal) setOpen(true)
  }, [reveal?.seq])
  const calls = step.rows.length
  const shown = open && calls > 0
  return (
    <li className="plan-step" data-status={step.status}>
      <button
        type="button"
        className="plan-step-line"
        aria-expanded={calls ? shown : undefined}
        disabled={!calls}
        onClick={() => {
          setOpening(!open)
          setOpen(!open)
        }}
        title={!calls ? 'No tool calls were made during this step' : shown ? 'Hide this step’s tool calls' : `Show the ${calls} tool call${calls === 1 ? '' : 's'} made during this step`}
      >
        <span className={`plan-mark${step.status === 'in_progress' && working ? ' is-working t-tool-spin' : ''}`} role="img" aria-label={STATUS_LABEL[step.status]}>
          {step.status === 'completed' && <Icon name="check" size={11} />}
        </span>
        <span className="plan-step-text">{step.content}</span>
        {calls > 0 && (
          <>
            <span className="plan-step-calls">
              {calls} call{calls === 1 ? '' : 's'}
            </span>
            <span className="plan-step-chevron" aria-hidden>
              <Icon name="chevronRight" size={12} />
            </span>
          </>
        )}
      </button>
      {shown && <div className={`plan-step-body${opening ? ' is-opening' : ''}`}>{children}</div>}
    </li>
  )
}

export function NextStepBox({ next, onReply, blocked, forks }: { next: NextStep; onReply?: (label: string) => void | Promise<void>; blocked?: string | null; forks?: boolean }) {
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reply = async (label: string) => {
    if (!onReply || sending) return
    setSending(true)
    setError(null)
    try {
      await onReply(label)
    } catch (e) {
      setError(plainError(e))
    } finally {
      setSending(false)
    }
  }
  return (
    <section className="next-step" aria-label="Next step">
      {next.recap && <p className="next-step-recap">{next.recap}</p>}
      <p className="next-step-ask">{next.ask}</p>
      <div className="next-step-actions">
        {next.actions.map((a, i) => {
          const why = a.action
            ? `“${a.label}” is an action of the Claude app (${a.action}); Neurath can’t run it. Do it in the Claude app, or ask for it in a message.`
            : !onReply
              ? 'This chat can’t be continued from Neurath (its folder is unknown, or it runs elsewhere)'
              : sending
                ? 'Sending…'
                : (blocked ?? null)
          return (
            <button
              key={i}
              type="button"
              className={`btn btn-sm ${i === 0 ? 'btn-primary' : 'btn-secondary'}`}
              data-action={a.action}
              disabled={why !== null}
              title={why ?? (forks ? `Send “${a.label}” to a fork of this chat (it is still being written to elsewhere)` : `Send “${a.label}” as your next message`)}
              onClick={() => void reply(a.label)}
            >
              {a.label}
            </button>
          )
        })}
      </div>
      {error && (
        <p className="next-step-error small" role="alert">
          Not sent: {error}
        </p>
      )}
    </section>
  )
}
