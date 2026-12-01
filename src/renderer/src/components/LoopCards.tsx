import { Card } from '@/components/ui'
import { updatePersistent } from '@/data/persist'
import { usePolled } from '@/data/polled'
import { showSpeed } from '@/data/areas'
import { relativeTime } from '@/data/sessions'
import { span, useSpeed } from '@/data/speed'
import { verdictLine } from '@/data/verdict'
import type { ResearchView } from '../../../shared/research'
import { median } from '../../../shared/stats'
import { toMergeTimes } from '../../../shared/speed'
import { JUDGES } from '../../../shared/judge'

export function LoopCards() {
  const { value: speed } = useSpeed('24h')
  const { value: research } = usePolled('research.view', () => window.neurath.call<ResearchView | null>('research.view'), 15_000)
  const today = new Date().setHours(0, 0, 0, 0)
  const merged = speed?.ledger.accepted.filter((a) => Date.parse(a.mergedAt) >= today) ?? []
  const toMerge = median(toMergeTimes(merged))
  const toWindow = median(merged.filter((a) => a.toWindowMs !== null).map((a) => a.toWindowMs!))
  const speedReview = speed?.reviews.find((r) => r.state === 'done')
  const researchReview = research?.reviews.find((r) => r.state === 'done')
  return (
    <div className="lo-loop">
      <Card
        title="Harness"
        aside={
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={showSpeed}
            title="Open the speed agent in the Harness tab"
          >
            {JUDGES.speed.name}
          </button>
        }
      >
        <p className="lo-loop-figure">
          {speed === null ? (
            <span className="muted">Reading the sessions on this repo…</span>
          ) : merged.length ? (
            <>
              <strong>{merged.length}</strong> merged today · request to merge <strong>{toMerge === null ? 'n/a' : span(toMerge)}</strong>
              {toWindow !== null && (
                <>
                  , then <strong>{span(toWindow)}</strong> to this window
                </>
              )}
            </>
          ) : (
            <span className="muted">Nothing merged today yet.</span>
          )}
        </p>
        {speed !== null && <Verdict line={verdictLine(speedReview?.markdown ?? null)} at={speedReview?.startedAt} who={JUDGES.speed.name} />}
      </Card>
      <Card
        title="Research"
        aside={
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              updatePersistent('runlog.review', false, true)
              window.location.hash = '/graph'
            }}
            title={`Open ${JUDGES.research.name}, the research-quality agent, on the Runlog screen`}
          >
            Research review
          </button>
        }
      >
        <p className="lo-loop-figure">
          {research === null ? (
            <span className="muted">Reading the research chats…</span>
          ) : (
            <>
              <strong>{research.sessions.length}</strong> research chat{research.sessions.length === 1 ? '' : 's'} with trax workers
              {research.experiments !== null ? (
                <>
                  {' '}
                  · <strong>{research.experiments}</strong> experiments in Runlog
                </>
              ) : (
                <span className="muted"> · Runlog can’t be read</span>
              )}
            </>
          )}
        </p>
        {research !== null && <Verdict line={verdictLine(researchReview?.markdown ?? null)} at={researchReview?.startedAt} who={`${JUDGES.research.name} (research-quality agent)`} />}
      </Card>
    </div>
  )
}

function Verdict({ line, at, who }: { line: string | null; at?: string; who: string }) {
  if (!line) return <p className="muted small">No review yet.</p>
  return (
    <p className="lo-loop-verdict small">
      <span className="muted">
        {who} · {at ? relativeTime(at) : ''}:
      </span>{' '}
      {line}
    </p>
  )
}
