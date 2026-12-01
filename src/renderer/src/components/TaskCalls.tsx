import { useEffect, useState, type ReactNode } from 'react'
import { AgentTag } from '@/components/AgentAvatar'
import { Icon } from '@/components/icons'
import { taskTitle } from '@/data/tasks'
import { TASK_STATUS, findTask, useTaskLinks, type TaskCallKind } from '@/data/task-links'
import { usePersistentState } from '@/data/persist'
import { AttachmentThumbs } from '@/components/Attachments'
import type { Task } from '../../../shared/coordinator'
import type { Attachment } from '../../../shared/attachments'

function TaskDot({ task }: { task: Task }) {
  return <span className="task-dot" data-state={task.state} role="img" aria-label={TASK_STATUS[task.state]} />
}

export function TaskLink({ id, item, children }: { id: string; item: boolean; children: ReactNode }) {
  const links = useTaskLinks()
  const task = links && findTask(links.tasks, id)
  if (!links || !task) return <span>{children}</span>
  return (
    <span className="task-ref">
      {item && <TaskDot task={task} />}
      <a
        href="#/harness"
        className="task-link"
        title={`${taskTitle(task)}\n\nOpen this task’s chat in the right pane`}
        onClick={(e) => {
          e.preventDefault()
          links.open(task)
        }}
      >
        {children}
      </a>
    </span>
  )
}

export function RefusedStart({ title, reason, retried, memoryKey, revealSeq, call }: { title: string | null; reason: string; retried: Task | null; memoryKey: string; revealSeq?: number; call: ReactNode }) {
  const links = useTaskLinks()
  const [open, setOpen] = usePersistentState(`task-call.${memoryKey}.open`, false)
  const [opening, setOpening] = useState(false)
  useEffect(() => {
    if (revealSeq !== undefined) setOpen(true)
  }, [revealSeq])
  const name = title ?? 'a task'
  return (
    <div className={`task-call task-call-refused${open ? ' is-open' : ''}`} data-state={retried ? 'retried' : 'refused'}>
      <div className="task-line" title={`Not started: ${reason}`}>
        <Icon name="close" size={11} />
        {retried ? (
          <span>
            Not started at first ({reason}), then started as <AgentTag id={retried.id} />{' '}
            <a
              href="#/harness"
              className="task-link"
              title={`${taskTitle(retried)}\n\nOpen this task’s chat in the right pane`}
              onClick={(e) => {
                e.preventDefault()
                links?.open(retried)
              }}
            >
              {retried.title}
            </a>
          </span>
        ) : (
          <span>
            Not started: {reason} · <span className="task-line-title">{name}</span>
          </span>
        )}
        <button type="button" className="task-call-toggle" aria-expanded={open} onClick={() => (setOpening(!open), setOpen(!open))} title={open ? 'Hide the call' : 'Show the call: its brief, the refusal and timing'}>
          <Icon name="chevronRight" size={11} />
          <span className="sr-only">{open ? 'Hide the call' : 'Show the call'}</span>
        </button>
      </div>
      {open && <div className={`task-call-body${opening ? ' is-opening' : ''}`}>{call}</div>}
    </div>
  )
}

const LINE_VERB:Record<Exclude<TaskCallKind, 'start'>, string> = { send: 'Sent to', close: 'Closed' }

export function TaskCall({ kind, task, images = [], memoryKey, revealSeq, call }: { kind: TaskCallKind; task: Task; images?: Attachment[]; memoryKey: string; revealSeq?: number; call: ReactNode }) {
  const links = useTaskLinks()
  const [open, setOpen] = usePersistentState(`task-call.${memoryKey}.open`, false)
  const [opening, setOpening] = useState(false)
  useEffect(() => {
    if (revealSeq !== undefined) setOpen(true)
  }, [revealSeq])
  const openTask = () => links?.open(task)
  const disclosure = (
    <button type="button" className="task-call-toggle" aria-expanded={open} onClick={() => {
        setOpening(!open)
        setOpen(!open)
      }} title={open ? 'Hide the call' : 'Show the call: its arguments, result and timing'}>
      <Icon name="chevronRight" size={11} />
      <span className="sr-only">{open ? 'Hide the call' : 'Show the call'}</span>
    </button>
  )
  return (
    <div className={`task-call task-call-${kind}${open ? ' is-open' : ''}`} data-state={task.state}>
      {kind === 'start' ? (
        <div className="task-card" title={taskTitle(task)} onClick={(e) => !(e.target as Element).closest('a, button') && openTask()}>
          <TaskDot task={task} />
          <span className="task-card-text">
            <span className="task-card-title">
              <AgentTag id={task.id} /> {task.title}
            </span>
            <span className="task-card-status">{TASK_STATUS[task.state]}</span>
          </span>
          <AttachmentThumbs attachments={images} />
          <button type="button" className="btn btn-ghost btn-sm task-card-view" onClick={openTask} title="Open this task’s chat in the right pane">
            View chat
          </button>
          {disclosure}
        </div>
      ) : (
        <div className="task-line">
          <Icon name={kind === 'send' ? 'reply' : 'close'} size={11} />
          <span>
            {LINE_VERB[kind]} <AgentTag id={task.id} />{' '}
            <a
              href="#/harness"
              className="task-link"
              title={`${taskTitle(task)}\n\nOpen this task’s chat in the right pane`}
              onClick={(e) => {
                e.preventDefault()
                openTask()
              }}
            >
              {task.title}
            </a>
          </span>
          <AttachmentThumbs attachments={images} />
          {disclosure}
        </div>
      )}
      {open && <div className={`task-call-body${opening ? ' is-opening' : ''}`}>{call}</div>}
    </div>
  )
}
