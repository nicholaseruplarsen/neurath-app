import { useMemo } from 'react'
import { ago, useInbox } from '@/data/inbox'
import { openAgent } from '@/data/home'
import { chatOpenProps } from '@/data/chat-open'
import { computeAsks, type ComputeAsk } from '@/data/compute-asks'

function useComputeAsks(): ComputeAsk[] {
  const inbox = useInbox()
  return useMemo(() => computeAsks(inbox?.rows), [inbox])
}

export function ComputeBadge() {
  const n = useComputeAsks().length
  if (!n) return null
  return (
    <span className="nav-badge nav-compute-badge" aria-label={`${n} waiting on you`} title={`${n} Compute ask${n === 1 ? '' : 's'} waiting on you`}>
      {n > 99 ? '99+' : n}
    </span>
  )
}

export function ComputeAsksSection() {
  const asks = useComputeAsks()
  if (!asks.length) return null
  return (
    <section className="cp-asks" aria-label="Waiting on you">
      <div className="cp-asks-head">
        Waiting on you <span className="muted">· {asks.length}</span>
      </div>
      <ul>
        {asks.map((a) => (
          <li key={a.id}>
            <button type="button" className="cp-ask" {...chatOpenProps(a.id)} title={`Open ${a.name}’s chat to answer`} onClick={() => openAgent(a.id)}>
              <span className="cp-ask-name">{a.name}</span>
              <span className="cp-ask-q">{a.question}</span>
              {a.waits && <span className="cp-ask-waits">Waits: {a.waits}</span>}
              <span className="cp-ask-at muted" title={new Date(a.at).toLocaleString()}>
                {ago(a.at)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
