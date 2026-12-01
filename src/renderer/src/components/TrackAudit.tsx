import { useEffect, useRef, useState } from 'react'
import { MessageContent } from '@/components/MessageContent'
import { when } from '@/data/platform'
import { startTrackAudit, useTrackAudits } from '@/data/tracks'
import type { TrackAudit } from '../../../shared/tracks'

const VERDICT_TEXT = { saturated: 'Saturated', not_saturated: 'Not saturated' } as const

export function TrackAuditSection({ id, onVerdict }: { id: string; onVerdict?: () => void }) {
  const audits = useTrackAudits(id)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [whole, setWhole] = useState(false)
  const list = audits.value?.audits ?? []
  const latest = list[0]
  const running = latest?.state === 'running'
  const start = async () => {
    setStarting(true)
    setError(null)
    try {
      await startTrackAudit(id)
      await audits.reload()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setStarting(false)
    }
  }
  const lastVerdict = list.find((a) => a.verdict)
  const verdictId = lastVerdict?.id
  const notify = useRef(onVerdict)
  notify.current = onVerdict
  const seen = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (verdictId && seen.current !== undefined && seen.current !== verdictId) notify.current?.()
    seen.current = verdictId ?? ''
  }, [verdictId])
  return (
    <section className="tk-section tk-audit" aria-label="External audit">
      <div className="tk-controls">
        <h2 className="tk-h">External audit</h2>
        <span className="muted small">The research-quality judge audits the track adversarially, from its posts and evidence, and its verdict is the external validator.</span>
        <button
          type="button"
          className="btn btn-sm tk-audit-run"
          disabled={running || starting}
          title={running ? 'An audit is already running' : 'Start an adversarial audit of this track (Opus, high effort, with web search)'}
          onClick={() => void start()}
        >
          {running ? 'Auditing…' : starting ? 'Starting…' : latest ? 'Audit again' : 'Run audit'}
        </button>
      </div>
      {error && <p className="nb-error">Couldn’t start the audit: {error}</p>}
      {audits.error && !audits.value && <p className="nb-error">Audits unavailable: {audits.error}</p>}
      {!latest && !audits.error && <p className="muted">No audit yet. Run one when the track’s lead thinks it is saturated, or any time to find what is weak.</p>}
      {latest && <AuditHead a={latest} />}
      {latest?.state === 'failed' && <p className="nb-error">{latest.error ?? 'The audit failed'}</p>}
      {latest?.markdown && (
        <div className="sp-markdown tk-audit-text">
          <MessageContent text={whole ? latest.markdown : cut(latest.markdown)} />
          {cut(latest.markdown) !== latest.markdown && (
            <button type="button" className="btn btn-ghost btn-sm" data-action="local" onClick={() => setWhole((w) => !w)}>
              {whole ? 'Show less' : 'Show the whole audit'}
            </button>
          )}
        </div>
      )}
      {lastVerdict && lastVerdict !== latest && (
        <p className="muted small">
          Last verdict: {VERDICT_TEXT[lastVerdict.verdict!.verdict]}, {when(lastVerdict.startedAt)}.
        </p>
      )}
    </section>
  )
}

function AuditHead({ a }: { a: TrackAudit }) {
  return (
    <div className="tk-audit-head">
      <span className={`tk-validator is-${a.verdict?.verdict ?? 'none'}`}>{a.state === 'running' ? 'Running' : a.verdict ? VERDICT_TEXT[a.verdict.verdict] : a.state === 'failed' ? 'Failed' : 'No verdict'}</span>
      {a.verdict?.confidence != null && <span className="muted">confidence {Math.round(a.verdict.confidence * 100)}%</span>}
      <span className="muted">started {when(a.startedAt)}</span>
      {a.finishedAt && <span className="muted">finished {when(a.finishedAt)}</span>}
      {a.costUsd != null && <span className="muted">${a.costUsd.toFixed(2)}</span>}
      {a.verdict?.note && <p className="tk-audit-note">{a.verdict.note}</p>}
    </div>
  )
}

function cut(md: string): string {
  const i = md.search(/\n#{1,3} /)
  const j = i > 0 ? md.indexOf('\n#', i + 2) : -1
  return j > 0 ? md.slice(0, j).trim() : md
}
