import { useState, type ReactNode } from 'react'
import { MessageContent } from '@/components/MessageContent'

export function GoalEvent({ line, goal, how, cwd }: { line: ReactNode; goal?: string; how?: string; cwd?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="t-goal">
      {line}
      <div
        role="button"
        data-action="local"
        tabIndex={0}
        className={`t-goal-body${open ? ' open' : ''}`}
        aria-expanded={open}
        title={open ? 'Click to collapse' : 'Show the full goal and how it was met'}
        onClick={(e) => {
          if (open && (e.target as HTMLElement).closest('a, button')) return
          if (open && window.getSelection()?.toString()) return
          setOpen(!open)
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
          e.preventDefault()
          setOpen(!open)
        }}
      >
        {goal && (
          <span className="t-goal-row">
            <span className="t-goal-label">Goal</span>
            <span className="t-goal-text">{goal}</span>
          </span>
        )}
        {how && (
          <span className="t-goal-row">
            <span className="t-goal-label">Met by</span>
            <span className="t-goal-text">{open ? <MessageContent text={how} cwd={cwd} /> : how.replace(/\s+/g, ' ')}</span>
          </span>
        )}
      </div>
    </div>
  )
}
