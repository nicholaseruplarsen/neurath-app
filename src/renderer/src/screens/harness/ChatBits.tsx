import { useRef } from 'react'
import { Ticking } from '@/components/Ticking'
import { Chip } from '@/components/ui'
import { OFFLINE_NOTICE_S, type Offline } from '@/data/agent-view'
import { useTickWhen } from '@/data/chat-status'
import { useMotionOn } from '@/data/motion'
import { QUIET_S, duration, quietState, type QuietContext } from '@/data/quiet'
import { useRunningCalls } from '@/data/running-calls'
import { relativeTime } from '@/data/sessions'
import type { AgentView, ChatSummary } from '../../../../shared/agent'
import type { Provider } from '../../../../shared/sessions'

export function OfflineNotice({ offline }: { offline: NonNullable<Offline> }) {
  const shown = useTickWhen(true, (now) => now - offline.since >= OFFLINE_NOTICE_S * 1000)
  if (!shown) return null
  return (
    <div className="hxl-offline small" role="status">
      Can’t reach the session right now ({offline.reason}). What’s shown may be out of date; retrying…
    </div>
  )
}

const secondsSince = (iso: string | null | undefined, now: number) => (iso ? Math.max(0, Math.floor((now - Date.parse(iso)) / 1000)) : null)

function workingText(status: AgentView['status'], now: number): string {
  const elapsedS = secondsSince(status.runningSince, now)
  const quiet = quietState(status, now)
  return `Working${elapsedS !== null ? ` · ${duration(elapsedS)}` : ''}${quiet && quiet.seconds >= QUIET_S ? ` · quiet ${duration(quiet.seconds)}` : ''}${status.queued.length ? ` · ${status.queued.length} queued` : ''}`
}

export function WorkingChip({ status }: { status: AgentView['status'] }) {
  const ref = useRef<HTMLSpanElement>(null)
  useMotionOn(ref, true, 'pop', { onMount: true })
  return (
    <span ref={ref} className="hxl-working" title="How long this message has been running. It measures activity, not progress.">
      <Chip tone="info" dot>
        <Ticking className="hxl-working-text" text={(now) => workingText(status, now)} />
      </Chip>
    </span>
  )
}

export function QuietNotice({ status, provider, id, ctx }: { status: AgentView['status']; provider: Provider; id: string | null | undefined; ctx?: QuietContext }) {
  const noticed = useTickWhen(!!status.running, (now) => !!quietState(status, now, ctx)?.notice)
  const calls = useRunningCalls(provider, id, noticed)
  if (!noticed || calls.length) return null
  return (
    <div className="hxl-quiet small" role="status">
      <Ticking text={(now) => quietState(status, now, ctx)?.notice ?? ''} />
    </div>
  )
}

export function PreviousChats({ chats, onOpen, onAll }: { chats: ChatSummary[] | null; onOpen: (id: string) => void; onAll: () => void }) {
  if (chats === null) return <p className="muted small">Reading your chats…</p>
  const earlier = chats.filter((c) => !c.archived && !c.active && !c.empty)
  return (
    <section className="hxl-previous" aria-label="Previous chats">
      <div className="hxl-loop-head">
        Previous chats
        {earlier.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onAll} title="Find, rename or archive a chat">
            All chats
          </button>
        )}
      </div>
      {earlier.length === 0 ? (
        <p className="muted small">No earlier Harness chats yet.</p>
      ) : (
        <ul>
          {earlier.slice(0, 8).map((c) => (
            <li key={c.id}>
              <button type="button" className="hxl-previous-row" onClick={() => onOpen(c.id)} title={`Open “${c.title}”`}>
                <span className="hxl-previous-title">{c.title}</span>
                <Ticking className="muted small" text={(now) => relativeTime(c.updatedAt, now)} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
