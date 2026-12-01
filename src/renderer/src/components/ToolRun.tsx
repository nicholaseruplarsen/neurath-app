import { ClaudeWorking } from './ClaudeWorking'
import { useEffect, useRef, type ReactNode } from 'react'
import { useExpand } from '@/data/expand'
import { Icon } from '@/components/icons'
import { Elapsed, ToolSummary } from '@/components/ToolActivity'
import { RunningOutput } from '@/components/RunningCalls'
import { usePersistentState } from '@/data/persist'
import { useRevealIn } from '@/data/reveal'
import { STRIP_MAX, runSpanMs, runSummary, type ToolState } from '@/data/tool-runs'
import { CallCostLine } from '@/components/CallCost'
import { AttachmentImages } from '@/components/Attachments'
import type { Provider, ToolItem } from '../../../shared/sessions'

export function ToolRun({ items, states, memoryKey, indices, session, children }: { items: ToolItem[]; states: ToolState[]; memoryKey: string; indices: number[]; session?: { provider: Provider; id: string }; children: ReactNode }) {
  const [open, setOpen] = usePersistentState(`tool-run.${memoryKey}.open`, false)
  const rootRef = useRef<HTMLDivElement>(null)
  const clipRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const expand = useExpand(open, rootRef, clipRef, bodyRef)
  const reveal = useRevealIn(indices)
  useEffect(() => {
    if (reveal) setOpen(true)
  }, [reveal?.seq])
  const live = states.map((s) => s === 'running' || s === 'awaiting').lastIndexOf(true)
  const failed = states.filter((s) => s === 'error').length
  const state: ToolState = live >= 0 ? states[live] : failed ? 'error' : states.includes('stopped') ? 'stopped' : 'ok'
  const took = live >= 0 ? null : runSpanMs(items)
  const shown = states.slice(-STRIP_MAX)
  const toggle = () => {
    expand.before()
    setOpen(!open)
  }
  const single = items.length === 1
  return (
    <div ref={rootRef} className={`t-run${open || single ? ' is-open' : ''}${single ? ' is-single' : ''}`} data-state={state}>
      <button type="button" hidden={single} className="t-run-line" aria-expanded={open} onClick={toggle} title={open ? 'Fold these calls into one line' : `Show all ${items.length} calls`}>
        <RunMark state={state} failed={failed} stopped={states.filter((x) => x === 'stopped').length} />
        <span className="t-run-text">
          {live >= 0 ? (
            <span className="t-run-now">
              <ToolSummary item={items[live]} state={states[live]} />
              <span className="t-run-glint" aria-hidden>
                <span>
                  <ToolSummary item={items[live]} state={states[live]} />
                </span>
              </span>
            </span>
          ) : (
            runSummary(items)
          )}
        </span>
        <span className="t-run-strip" aria-label={`${items.length} calls${failed ? `, ${failed} failed` : ''}`}>
          {states.length > STRIP_MAX && <span className="t-run-more">+{states.length - STRIP_MAX}</span>}
          {shown.map((s, i) => (
            <i key={states.length - shown.length + i} data-state={s} />
          ))}
        </span>
        <span className="t-run-meta">
          {failed > 0 && <span className="t-run-failed">{failed} failed · </span>}
          {items.length} calls{took !== null ? ` · ${span(took)}` : ''}
        </span>
        {session && indices.length === items.length && <CallCostLine provider={session.provider} chat={session.id} indices={indices} host=".t-run-line" live={live >= 0} />}
        {live >= 0 && states[live] === 'running' && <Elapsed since={items[live].time} />}
        <span className="t-run-chevron" aria-hidden>
          <Icon name="chevronRight" size={12} />
        </span>
      </button>
      {!open && !single && live >= 0 && <RunningOutput id={items[live].id} />}
      {!open && !single && <AttachmentImages attachments={items.flatMap((t) => t.images ?? [])} source={session} />}
      <div ref={clipRef} className={`t-run-clip${expand.closing ? ' is-closing' : ''}`} hidden={!expand.shown && !single} inert={expand.closing || undefined}>
        <div ref={bodyRef} className="t-run-body">
          {children}
        </div>
      </div>
    </div>
  )
}

function RunMark({ state, failed, stopped }: { state: ToolState; failed: number; stopped: number }) {
  if (state === 'running') return <ClaudeWorking activity="think" label="Running" />
  if (state === 'awaiting') return <span className="t-tool-mark t-tool-mark-awaiting" role="img" aria-label="Waiting for a result" title="Waiting for a result" />
  if (state === 'error') {
    const t = `${failed} ${failed === 1 ? 'call' : 'calls'} failed`
    return (
      <span className="t-tool-mark t-tool-mark-error" role="img" aria-label={t} title={t}>
        <Icon name="alert" size={12} />
      </span>
    )
  }
  if (state === 'stopped') {
    const t = `Interrupted: the session stopped before ${stopped === 1 ? '1 call' : `${stopped} calls`} returned a result`
    return (
      <span className="t-tool-mark t-tool-mark-stopped" role="img" aria-label={t} title={t}>
        <Icon name="pause" size={12} />
      </span>
    )
  }
  return (
    <span className="t-tool-mark t-tool-mark-ok" role="img" aria-label="All calls completed" title="All calls completed">
      <Icon name="check" size={12} />
    </span>
  )
}

function span(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`
}
