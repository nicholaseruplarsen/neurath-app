import { useState, type ReactNode } from 'react'
import { Chip } from '@/components/ui'
import { MessageContent } from '@/components/MessageContent'
import { relativeTime } from '@/data/sessions'
import type { JudgeReview, Suggestion } from '../../../shared/judge'

export function ReviewSection<R extends JudgeReview>({
  reviews,
  start,
  reload,
  controls,
  emptyNote,
  runningNote,
  startTitle,
  extra,
  actions
}: {
  reviews: R[]
  start: () => Promise<unknown>
  reload: () => Promise<void>
  controls?: ReactNode
  emptyNote: string
  runningNote: string
  startTitle: string
  extra?: (review: R) => ReactNode
  actions: (s: Suggestion, index: number, review: R) => ReactNode
}) {
  const [shown, setShown] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const review = reviews.find((r) => r.id === shown) ?? reviews[0] ?? null
  const running = reviews.some((r) => r.state === 'running')
  return (
    <section className="sp-section sp-review">
      <div className="sp-review-head">
        <h4 className="sp-h">Review</h4>
        {controls}
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setStarting(true)
            setStartError(null)
            start()
              .then(() => setShown(null))
              .catch((e: Error) => setStartError(e.message))
              .then(reload)
              .finally(() => setStarting(false))
          }}
          disabled={running || starting} title={running ? 'A review is running; it takes a minute or two' : startTitle}>
          {running || starting ? 'Reviewing…' : 'Review now'}
        </button>
      </div>
      {startError && <p className="hx-agents-error small">The review couldn’t start: {startError}</p>}
      {!review && <p className="muted small">{emptyNote}</p>}
      {review && (
        <div className="sp-review-body" data-state={review.state}>
          <div className="small muted">
            {review.state === 'running' && (
              <Chip tone="info" dot>
                Reviewing
              </Chip>
            )}
            {review.state === 'failed' && <Chip tone="danger">Failed</Chip>}{' '}
            {review.trigger === 'auto' ? 'After a request' : 'Asked for'} · {relativeTime(review.startedAt)}
            {review.costUsd !== null && ` · $${review.costUsd.toFixed(2)}`}
          </div>
          {extra?.(review)}
          {review.state === 'running' && <p className="muted small">{runningNote}</p>}
          {review.state === 'failed' && <p className="hx-agents-error small">{review.error}</p>}
          {review.suggestions.length > 0 && (
            <ol className="sp-suggestions">
              {review.suggestions.map((s, i) => (
                <li key={`${review.id}:${i}`} className="sp-suggestion">
                  <strong>{s.title}</strong>
                  {s.why && <span className="muted small">{s.why}</span>}
                  {s.details && (
                    <>
                      <div className="sp-markdown small">
                        <MessageContent text={s.message} />
                      </div>
                      <SuggestionDetails text={s.details} />
                    </>
                  )}
                  {actions(s, i, review)}
                </li>
              ))}
            </ol>
          )}
          {review.markdown && <ReviewText key={review.id} markdown={review.markdown} />}
        </div>
      )}
      {reviews.length > 1 && (
        <div className="sp-history small">
          <span className="muted">Earlier:</span>
          {reviews.slice(0, 6).map((r) => (
            <button key={r.id} type="button" className={`btn btn-ghost btn-sm${r.id === review?.id ? ' is-active' : ''}`} aria-pressed={r.id === review?.id} onClick={() => setShown(r.id)}>
              {relativeTime(r.startedAt)}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

function SuggestionDetails({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="sp-suggestion-details">
      <button type="button" className="btn btn-ghost btn-sm" aria-expanded={open} onClick={() => setOpen(!open)} title="The sessions, lines and checks behind this suggestion; they stay here and aren't sent">
        {open ? 'Hide details' : 'Details'}
      </button>
      {open && (
        <div className="sp-markdown small">
          <MessageContent text={text} />
        </div>
      )}
    </div>
  )
}

function ReviewText({ markdown }: { markdown: string }) {
  const [whole, setWhole] = useState(false)
  const second = markdown.search(/\n#{1,3} (?!Verdict)/)
  const short = second > 0 ? markdown.slice(0, second).trim() : markdown
  return (
    <div className="sp-markdown">
      <MessageContent text={whole ? markdown : short} />
      {short !== markdown && (
        <button type="button" className="btn btn-ghost btn-sm" aria-expanded={whole} onClick={() => setWhole(!whole)}>
          {whole ? 'Show the verdict only' : 'Read the whole review'}
        </button>
      )}
    </div>
  )
}
