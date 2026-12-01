import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { when } from '@/data/platform'
import { fmtNum } from '@/data/notes'
import { combined, EvidenceOpen, openRun, useEvidence, useEvidenceOpen, useVerdicts, VERDICT_LABEL } from '@/data/tracks'
import { VERDICT_RULE, type PredictionRow, type RunRow, type Verdict } from '../../../shared/tracks'
import '@/styles/tracks.css'

const MAX_PREDS = 150

export function VerdictMark({ verdict, title }: { verdict: Verdict | null; title?: string }) {
  const v = verdict ?? 'open'
  return <span className={`ev-mark is-${verdict ?? 'unknown'}`} role="img" aria-label={verdict ? VERDICT_LABEL[v] : 'Verdict loading'} title={title} />
}

export function EvidenceLink({ refs, children }: { refs: string[]; children: ReactNode }) {
  const open = useEvidenceOpen()
  const list = useVerdicts(refs)
  const verdict = combined(list)
  const why = list.filter(Boolean).map((v) => `${v!.ref}: ${VERDICT_LABEL[v!.verdict]}. ${v!.why}`).join('\n')
  const label = typeof children === 'string' ? children : refs.join(', ')
  if (!open)
    return (
      <span className="ev-link" title={why || refs.join(', ')}>
        {children}
        <VerdictMark verdict={verdict} />
      </span>
    )
  return (
    <a
      href={`#ev:${refs.join(',')}`}
      className={`ev-link is-${verdict ?? 'unknown'}`}
      title={`${why || refs.join(', ')}\nClick to see the evidence`}
      onClick={(e) => {
        e.preventDefault()
        open(refs, label)
      }}
    >
      {children}
      <VerdictMark verdict={verdict} />
    </a>
  )
}

export function EvidenceHost({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<{ refs: string[]; label: string } | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const open = useCallback((refs: string[], label: string) => {
    opener.current = document.activeElement as HTMLElement | null
    setShown({ refs, label })
  }, [])
  const close = useCallback(() => {
    setShown(null)
    opener.current?.focus?.()
  }, [])
  return (
    <EvidenceOpen.Provider value={open}>
      {children}
      {shown && <EvidenceSheet key={shown.refs.join(',')} refs={shown.refs} label={shown.label} onClose={close} />}
    </EvidenceOpen.Provider>
  )
}

function EvidenceSheet({ refs, label, onClose }: { refs: string[]; label: string; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    closeRef.current?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return (
    <aside className="ev-sheet" role="dialog" aria-label={`Evidence for ${label}`}>
      <header className="ev-sheet-head">
        <span className="ev-sheet-title">Evidence for “{label}”</span>
        <button ref={closeRef} type="button" className="btn btn-ghost btn-sm" onClick={onClose} title="Close (Esc)">
          Close
        </button>
      </header>
      <div className="ev-sheet-body">
        {refs.map((r) => (
          <EvidenceSection key={r} refId={r} />
        ))}
        <p className="ev-rule muted">{VERDICT_RULE}</p>
      </div>
    </aside>
  )
}

function EvidenceSection({ refId }: { refId: string }) {
  const ev = useEvidence(refId)
  const e = ev.value
  if (!e) return <section className="ev-section"><p className={ev.error ? 'nb-error' : 'muted'}>{ev.error ? `Can’t read ${refId}: ${ev.error}` : `Reading ${refId} from the research platform…`}</p></section>
  return (
    <section className="ev-section">
      <h3 className="ev-label">
        <VerdictMark verdict={e.verdict} />
        <span>{e.label}</span>
      </h3>
      <p className={`ev-verdict is-${e.verdict}`}>
        <b>{VERDICT_LABEL[e.verdict]}.</b> {e.why}
      </p>
      {e.error && <p className="nb-error">Part of the platform didn’t answer: {e.error}</p>}
      {e.beliefs.length > 0 && (
        <div className="ev-group">
          <h4>Beliefs</h4>
          {e.beliefs.map((b) => (
            <p key={b.seq} className="ev-belief">
              <VerdictMark verdict={b.verdict} />
              <span>
                <b>#{b.seq}</b> {b.title}
                <span className="muted"> · {b.judgement ?? 'not judged'}{b.confidence !== null ? ` · confidence ${fmtNum(b.confidence)}` : ''}</span>
              </span>
            </p>
          ))}
        </div>
      )}
      {e.inquiries.map((q) => (
        <div key={q.seq} className="ev-group">
          <h4>
            {q.kind} #{q.seq}
          </h4>
          <p>{q.title}</p>
          <p className="muted">
            {q.status ?? 'no status'}
            {q.created ? ` · ${when(q.created)}` : ''}
            {q.outcome ? ` · ${q.outcome}` : ''}
          </p>
        </div>
      ))}
      {e.runs.length > 0 && <RunsList runs={e.runs} />}
      {e.predictions.length > 0 && <PredictionTable rows={e.predictions} />}
      {!e.found && <p className="muted">Nothing on the platform carries this id yet: no run card, Prediction, Belief or Experiment.</p>}
    </section>
  )
}

function RunsList({ runs }: { runs: RunRow[] }) {
  return (
    <div className="ev-group">
      <h4>Runs</h4>
      {runs.map((r) => (
        <button key={r.run_id} type="button" className="ev-run" onClick={() => openRun(r.run_id)} title={`Open ${r.run_id}’s run card in Research › Runs`}>
          <span className="rc-id">{r.run_id}</span>
          <span className={`rc-status is-${r.status}`}>{r.status}</span>
          <span className="ev-run-title">{r.title}</span>
          <span className="muted">{r.resolved ? `${r.inside90}/${r.resolved} in 90%` : when(r.started)}</span>
        </button>
      ))}
    </div>
  )
}

function PredictionTable({ rows }: { rows: PredictionRow[] }) {
  const shown = rows.slice(0, MAX_PREDS)
  const resolved = rows.filter((r) => r.inside90 !== null)
  return (
    <div className="ev-group">
      <h4>
        Predictions <span className="muted">· {resolved.filter((r) => r.inside90).length} of {resolved.length} resolved inside 90%</span>
      </h4>
      <div className="ev-preds" role="table" aria-label="Predictions">
        {shown.map((p) => (
          <div key={p.seq} className="ev-pred" role="row" title={`#${p.seq}${p.id ? ` ${p.id}` : ''} · ${p.quantity ?? ''}\n5% ${p.q05 ?? '—'} · 50% ${p.q50 ?? '—'} · 95% ${p.q95 ?? '—'} · observed ${p.observed ?? '—'} · ${p.status ?? ''}`}>
            <span className="ev-pred-id" role="cell">{p.id ?? `#${p.seq}`}</span>
            <span className="ev-pred-q muted" role="cell">{p.quantity ?? '—'}</span>
            <Interval p={p} />
            <span role="cell" className="ev-pred-obs">{p.observed === null ? <span className="muted">{p.status ?? 'open'}</span> : fmtNum(p.observed)}</span>
            <VerdictMark verdict={p.inside90 === null ? 'open' : p.inside90 ? 'confirmed' : 'denied'} />
          </div>
        ))}
      </div>
      {rows.length > shown.length && <p className="muted">and {rows.length - shown.length} more</p>}
    </div>
  )
}

function Interval({ p }: { p: PredictionRow }) {
  const vals = [p.q05, p.q50, p.q95, p.observed].filter((v): v is number => v !== null && Number.isFinite(v))
  if (vals.length < 2) return <span role="cell" className="ev-int" />
  let [lo, hi] = [Math.min(...vals), Math.max(...vals)]
  const pad = (hi - lo) * 0.08 || 1
  lo -= pad
  hi += pad
  const x = (v: number) => ((v - lo) / (hi - lo)) * 100
  return (
    <span role="cell" className="ev-int">
      <svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden>
        <line x1={0} x2={100} y1={5} y2={5} className="ev-int-axis" />
        {p.q05 !== null && p.q95 !== null && <rect x={x(Math.min(p.q05, p.q95))} width={Math.max(0.5, Math.abs(x(p.q95) - x(p.q05)))} y={2} height={6} rx={1} className="ev-int-band" />}
        {p.q50 !== null && <line x1={x(p.q50)} x2={x(p.q50)} y1={1} y2={9} className="ev-int-mid" />}
      </svg>
      {p.observed !== null && <i className={`ev-int-obs${p.inside90 === false ? ' is-out' : ''}`} style={{ left: `${x(p.observed)}%` }} />}
    </span>
  )
}
