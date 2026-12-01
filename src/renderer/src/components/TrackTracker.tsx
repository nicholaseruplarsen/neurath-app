import { useMemo, useState } from 'react'
import { Plot } from '@/components/NotesBlocks'
import { VerdictMark } from '@/components/Evidence'
import { TrackBar } from '@/components/TrackBar'
import { TrackAuditSection } from '@/components/TrackAudit'
import { usePersistentState } from '@/data/persist'
import { duration, when } from '@/data/platform'
import { fmtNum } from '@/data/notes'
import { openRun, TRACKER_AXIS_KEY, TRACKER_IDEAS_KEY, TRACKER_LOG_KEY, TRACKER_SMOOTH_KEY, useEvidenceOpen, useTrackView, VERDICT_LABEL } from '@/data/tracks'
import type { ChartPoint, Outcome, RunRow, TrackChart, TrackIdea, TrackNotice, Verdict } from '../../../shared/tracks'
import type { KbPostInfo } from '../../../shared/kb'

type Axis = 'axis' | 'time'
type Pt = { x: number; y: number; lo?: number; hi?: number; label?: string }
const HEADER_RUNS = 4
const ROLLING = 50

export function TrackTracker({ id, posts, openPost }: { id: string; posts: KbPostInfo[]; openPost: (id: string) => void }) {
  const view = useTrackView(id)
  const [axis, setAxis] = usePersistentState<Axis>(TRACKER_AXIS_KEY, 'axis')
  const [log, setLog] = usePersistentState<boolean>(TRACKER_LOG_KEY, false)
  const [smooth, setSmooth] = usePersistentState<number>(TRACKER_SMOOTH_KEY, 0)
  const v = view.value
  if (!v)
    return (
      <div className="tk">
        <p className={view.error ? 'nb-error' : 'muted'}>
          {view.error ? <>Can’t build the tracker: {view.error} <button type="button" className="btn btn-sm" onClick={() => void view.reload()}>Retry</button></> : 'Reading the track’s runs, predictions and Beliefs from the research platform…'}
        </p>
      </div>
    )
  return (
    <div className="tk">
      <TrackBar id={id} record={v.record} onChange={() => void view.reload()} />
      {v.error && <p className="runs-warn">Part of the research platform didn’t answer: {v.error}</p>}
      <Notices notices={v.notices} />
      <TrackAuditSection id={id} onVerdict={() => void view.reload()} />
      <RunHeaders runs={v.runs} projects={v.projects} />
      <section className="tk-section" aria-label="Metrics">
        <div className="tk-controls">
          <h2 className="tk-h">Metrics</h2>
          <span className="view-switch" role="tablist" aria-label="X axis">
            {(['axis', 'time'] as const).map((a) => (
              <button key={a} type="button" role="tab" aria-selected={axis === a} className={axis === a ? 'is-on' : undefined} onClick={() => setAxis(a)} title={a === 'axis' ? 'Each sweep’s own axis (history length, half-life, model size…)' : 'When each prediction resolved'}>
                {a === 'axis' ? 'sweep axis' : 'time'}
              </button>
            ))}
          </span>
          <span className="view-switch" role="tablist" aria-label="Y scale">
            {[false, true].map((l) => (
              <button key={String(l)} type="button" role="tab" aria-selected={log === l} className={log === l ? 'is-on' : undefined} onClick={() => setLog(l)}>
                {l ? 'log' : 'linear'}
              </button>
            ))}
          </span>
          <label className="tk-smooth" title="Exponential smoothing of each line; double-click to turn off">
            smoothing
            <input type="range" min={0} max={0.95} step={0.05} value={smooth} onChange={(e) => setSmooth(Number(e.target.value))} onDoubleClick={() => setSmooth(0)} />
            <output>{smooth ? fmtNum(smooth) : 'off'}</output>
          </label>
        </div>
        <div className="tk-grid">
          <OutcomeCharts outcomes={v.outcomes} smooth={smooth} />
          {v.charts.map((c) => (
            <LawChart key={c.id} chart={c} axis={axis} log={log} smooth={smooth} />
          ))}
        </div>
        {!v.charts.length && !v.outcomes.length && <p className="muted">No sweep or prediction of this track has resolved yet, so there is nothing to chart.</p>}
        <p className="tk-note muted">No run logs per-step training metrics yet (MLflow has only the platform self-test), so these chart sweep axes and resolution time, not steps.</p>
      </section>
      <Ideas ideas={v.ideas} posts={posts} openPost={openPost} />
      <p className="tk-note muted">Built {when(v.built)} from the research platform and this track’s {v.posts.length} post{v.posts.length === 1 ? '' : 's'}.</p>
    </div>
  )
}

function Notices({ notices }: { notices: TrackNotice[] }) {
  if (!notices.length) return null
  return (
    <section className="tk-section tk-notices" aria-label="Notices">
      <h2 className="tk-h">Notices</h2>
      <div className="tk-feed" tabIndex={0}>
        {notices.map((n, i) => {
          const body = (
            <>
              <time className="tk-time">{when(n.at)}</time>
              <i className={`tk-dot is-${n.tone}`} aria-hidden />
              <span className="tk-feed-text">{n.text}</span>
            </>
          )
          return n.ref ? (
            <button key={i} type="button" className="tk-feed-row is-link" onClick={() => openRun(n.ref!)} title={`Open ${n.ref} in Research › Runs`}>
              {body}
            </button>
          ) : (
            <div key={i} className="tk-feed-row">
              {body}
            </div>
          )
        })}
      </div>
    </section>
  )
}

function RunHeaders({ runs, projects }: { runs: RunRow[]; projects: string[] }) {
  const [all, setAll] = useState(false)
  if (!runs.length) return <p className="muted tk-section">{projects.length ? `No ${projects.join(', ')} run cards on the platform yet.` : 'No run card is linked to this track yet: its posts cite no run or sweep the platform knows.'}</p>
  const shown = all ? runs : runs.slice(0, HEADER_RUNS)
  return (
    <section className="tk-section" aria-label="Runs">
      <h2 className="tk-h">
        Runs <span className="muted">· {runs.length}</span>
      </h2>
      <div className="tk-runs">
        {shown.map((r) => (
          <button key={r.run_id} type="button" className="tk-run" onClick={() => openRun(r.run_id)} title={`${r.run_id}: ${r.title}\nOpen its run card in Research › Runs`}>
            <span className="tk-run-top">
              <i className={`tk-dot is-${r.status === 'done' ? 'good' : r.status === 'cancelled' || r.status === 'running' ? 'info' : 'bad'}`} aria-hidden />
              <span className="rc-id">{r.run_id}</span>
              <span className="muted">{r.status}</span>
              <span className="tk-run-when muted">
                {when(r.started)} · {duration(r.started, r.ended)}
              </span>
            </span>
            <span className="tk-run-title">{r.title}</span>
            <span className="tk-kpis">
              <Kpi label="predictions" value={String(r.n_predictions)} />
              <Kpi label="inside 90%" value={r.resolved ? `${r.inside90}/${r.resolved}` : '—'} />
              <Kpi label="cost" value={r.cost_usd === null ? '—' : `$${r.cost_usd.toFixed(2)}`} />
              <Kpi label="gate A" value={r.gate_a === null ? '—' : r.gate_a ? 'passes' : 'fails'} />
            </span>
          </button>
        ))}
      </div>
      {runs.length > HEADER_RUNS && (
        <button type="button" className="btn btn-ghost btn-sm" data-action="local" onClick={() => setAll(!all)}>
          {all ? 'Show the newest only' : `Show all ${runs.length} runs`}
        </button>
      )}
    </section>
  )
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <span className="tk-kpi">
      <span className="tk-kpi-label muted">{label}</span>
      <span className="tk-kpi-value">{value}</span>
    </span>
  )
}

function ema(points: Pt[], s: number): Pt[] {
  if (!s || points.length < 3) return points
  const out: Pt[] = []
  let prev: Pt | null = null
  for (const p of points) {
    const k = (a: number | undefined, b: number | undefined) => (a === undefined || b === undefined ? a : s * b + (1 - s) * a)
    const q: Pt = prev ? { ...p, y: k(p.y, prev.y)!, lo: k(p.lo, prev.lo), hi: k(p.hi, prev.hi) } : p
    out.push(q)
    prev = q
  }
  return out
}

function LawChart({ chart, axis, log, smooth }: { chart: TrackChart; axis: Axis; log: boolean; smooth: number }) {
  const series = useMemo(() => {
    const xOf = (p: ChartPoint) => (axis === 'time' ? (p.at ? Date.parse(p.at) : NaN) : p.x)
    return chart.series
      .map((s) => ({ label: s.label, points: ema(s.points.map((p) => ({ x: xOf(p), y: p.y, lo: p.lo, hi: p.hi, label: p.run ?? undefined })).filter((p) => Number.isFinite(p.x)).sort((a, b) => a.x - b.x), smooth) }))
      .filter((s) => s.points.length)
  }, [chart, axis, smooth])
  const positive = series.every((s) => s.points.every((p) => p.y > 0 && (p.lo === undefined || p.lo > 0)))
  const last = series.find((s) => s.label === 'observed')?.points.at(-1)
  return (
    <figure className="tk-chart">
      <figcaption className="tk-chart-head">
        <span className="tk-chart-title" title={chart.title}>{chart.title}</span>
        {last && <span className="tk-chart-last">{fmtNum(last.y)}</span>}
      </figcaption>
      {series.length ? (
        <Plot series={series} kind="line" xLabel={axis === 'time' ? 'resolved' : chart.axis} yLabel={chart.title} time={axis === 'time'} logY={log && positive} />
      ) : (
        <p className="muted tk-empty">No point of this sweep has resolved yet{axis === 'time' ? ', so there is no time to plot it at' : ''}.</p>
      )}
      {log && !positive && <p className="tk-chart-note muted">Linear: it has values at or below 0.</p>}
    </figure>
  )
}

function OutcomeCharts({ outcomes, smooth }: { outcomes: Outcome[]; smooth: number }) {
  const { scatter, rolling } = useMemo(() => {
    const groups = new Map<string, Pt[]>()
    for (const o of outcomes) groups.set(o.group, [...(groups.get(o.group) ?? []), { x: Date.parse(o.at), y: Math.max(-4, Math.min(4, o.z)), label: o.id ?? `#${o.seq}` }])
    const roll: Pt[] = []
    const win: boolean[] = []
    for (const o of outcomes) {
      win.push(Math.abs(o.z) <= 1)
      if (win.length > ROLLING) win.shift()
      if (win.length >= Math.min(ROLLING, 10)) roll.push({ x: Date.parse(o.at), y: (100 * win.filter(Boolean).length) / win.length })
    }
    return { scatter: [...groups].slice(0, 8).map(([label, points]) => ({ label, points })), rolling: [{ label: `inside 90%, last ${ROLLING}`, points: ema(roll, smooth) }, { label: 'nominal 90%', points: roll.length ? [{ x: roll[0].x, y: 90 }, { x: roll.at(-1)!.x, y: 90 }] : [] }] }
  }, [outcomes, smooth])
  if (!outcomes.length) return null
  const lastShare = rolling[0].points.at(-1)?.y
  return (
    <>
      <figure className="tk-chart">
        <figcaption className="tk-chart-head">
          <span className="tk-chart-title">calibration/inside_90</span>
          {lastShare !== undefined && <span className="tk-chart-last">{fmtNum(lastShare)} %</span>}
        </figcaption>
        <Plot series={rolling.filter((s) => s.points.length)} kind="line" xLabel="resolved" yLabel="% inside 90%" time yMin={0} yMax={100} />
      </figure>
      <figure className="tk-chart">
        <figcaption className="tk-chart-head">
          <span className="tk-chart-title">predictions/z</span>
          <span className="tk-chart-last muted">{outcomes.length} resolved</span>
        </figcaption>
        <Plot series={scatter} kind="scatter" xLabel="resolved" yLabel="(observed − median) / half 90% interval" time />
        <p className="tk-chart-note muted">Inside ±1 is inside the 90% interval; clipped at ±4.</p>
      </figure>
    </>
  )
}

const FILTERS: ('all' | Verdict)[] = ['all', 'confirmed', 'denied', 'open']

function Ideas({ ideas, posts, openPost }: { ideas: TrackIdea[]; posts: KbPostInfo[]; openPost: (id: string) => void }) {
  const [filter, setFilter] = usePersistentState<'all' | Verdict>(TRACKER_IDEAS_KEY, 'all')
  const open = useEvidenceOpen()
  const count = (f: 'all' | Verdict) => (f === 'all' ? ideas.length : ideas.filter((i) => i.verdict === f).length)
  const shown = filter === 'all' ? ideas : ideas.filter((i) => i.verdict === filter)
  const title = (id: string) => posts.find((p) => p.id === id)?.title ?? id
  return (
    <section className="tk-section" aria-label="Ideas and their evidence">
      <div className="tk-controls">
        <h2 className="tk-h">Ideas</h2>
        <span className="view-switch" role="tablist" aria-label="Verdict">
          {FILTERS.map((f) => (
            <button key={f} type="button" role="tab" aria-selected={filter === f} className={filter === f ? 'is-on' : undefined} onClick={() => setFilter(f)}>
              {f === 'all' ? 'All' : VERDICT_LABEL[f]} {count(f)}
            </button>
          ))}
        </span>
      </div>
      {!ideas.length ? (
        <p className="muted">No post in this track cites a run, sweep, prediction, Experiment, Belief or Theory yet. Write its id (e4-0010, sw-…, Belief #105) next to the claim, or link a claim with [claim](ev:id).</p>
      ) : !shown.length ? (
        <p className="muted">No idea is {filter} yet.</p>
      ) : (
        <div className="tk-ideas">
          {shown.map((i) => (
            <div key={i.ref} className="tk-idea">
              <button type="button" className="tk-idea-main" disabled={!open} onClick={() => open?.([i.ref], i.ref)} title={`${VERDICT_LABEL[i.verdict]}: ${i.why}\nClick to see the evidence`}>
                <VerdictMark verdict={i.verdict} />
                <span className="tk-idea-ref">{i.ref}</span>
                <span className="tk-idea-text">{i.context}</span>
                <span className="tk-idea-why muted">{i.why}</span>
              </button>
              <button type="button" className="tk-idea-post wr-link" onClick={() => openPost(i.post)} title={`Open ${i.post}`}>
                {title(i.post)}
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
