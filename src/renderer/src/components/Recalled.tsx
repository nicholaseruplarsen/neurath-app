import '@/styles/recall-foot.css'
import { useState } from 'react'
import { findOnOpen } from '@/data/find-on-open'
import { providerLabel, relativeTime, sessionHash } from '@/data/sessions'
import type { Recalled } from '../../../shared/sessions'

export function RecalledSessions({ recalled: shown, chat, message }: { recalled: Recalled[]; chat?: string; message?: string }) {
  const [full, setFull] = useState<Recalled[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const held = shown.some((r) => r.held)
  const recalled = full ?? shown
  const open = () => {
    if (!held || full || !chat || !message) return
    setError(null)
    window.neurath.call<Recalled[]>('agent.recalled', chat, message).then(
      (r) => (r.length ? setFull(r) : setError('The passages are no longer on record')),
      (e: Error) => setError(`Couldn’t load the passages (${e.message}). Close and reopen to try again.`)
    )
  }
  return (
    <details className="t-recall" onToggle={(e) => e.currentTarget.open && open()}>
      <summary>
        Recalled from {recalled.length} past session{recalled.length === 1 ? '' : 's'}
      </summary>
      <p className="t-recall-note">Sent to Claude with your message, found by its words. Claude was told it is a lead to check against the code, not an answer.</p>
      <ol>
        {recalled.map((r) => (
          <li key={`${r.provider}:${r.id}`}>
            <a className="t-recall-link" href={sessionHash(r)} onClick={() => findOnOpen(r.provider, r.id, r.find)}>
              {r.title}
            </a>
            <span className="t-recall-where">
              {providerLabel(r.provider)} · {relativeTime(r.updatedAt)}
            </span>
            {!full && r.held ? <p className="t-recall-passage muted">{error ?? (chat && message ? `Loading ${r.held} passage${r.held === 1 ? '' : 's'}…` : 'The passages can’t be loaded here')}</p> : null}
            {r.passages.map((p, i) => (
              <p key={i} className="t-recall-passage">
                <span className="t-recall-who">{p.role === 'user' ? 'You' : providerLabel(r.provider)}</span> {p.text}
              </p>
            ))}
          </li>
        ))}
      </ol>
    </details>
  )
}
