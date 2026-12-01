import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { ContextMenu } from '@/components/ContextMenu'
import type { MenuItem } from '@/data/menu'
import { Icon } from '@/components/icons'
import { PaneResizer } from '@/components/PaneResizer'
import { Mono } from '@/components/ui'
import { KNOWLEDGE_TABS, lawPlot, num, orderBeliefs, pct, predictionStatus, scale, ticks, useKnowledge, useTheory, type KnowledgeTab } from '@/data/knowledge'
import { usePersistentState } from '@/data/persist'
import { relativeTime } from '@/data/sessions'
import type { Calibration, CalibrationSummary, KnowledgeOverview, PredictionRow, StaleBelief, TheoryRow } from '../../../shared/knowledge'

const TAB_LABEL: Record<KnowledgeTab, string> = { theories: 'Theories', calibration: 'Calibration', beliefs: 'Beliefs to review' }

type Menu = { x: number; y: number; items: MenuItem[] }
const copy = (text: string) => void navigator.clipboard.writeText(text)

export function KnowledgePanel({ onClose }: { onClose: () => void }) {
  const { value: result, error, reload } = useKnowledge()
  const [tab, setTab] = usePersistentState<KnowledgeTab>('knowledge.tab', 'theories')
  const [width, setWidth] = usePersistentState<number | null>('knowledge.width', null)
  const [menu, setMenu] = useState<Menu | null>(null)
  const summary = result?.ok ? result.summary : null
  const failed = result && !result.ok ? result.error : error
  const tabKeys = (e: KeyboardEvent) => {
    const i = KNOWLEDGE_TABS.indexOf(tab)
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? KNOWLEDGE_TABS.length - 1 : null
    if (next === null) return
    e.preventDefault()
    const t = KNOWLEDGE_TABS[(next + KNOWLEDGE_TABS.length) % KNOWLEDGE_TABS.length]
    setTab(t)
    ;(e.currentTarget.querySelector(`[data-tab="${t}"]`) as HTMLElement | null)?.focus()
  }
  useEffect(() => {
    const esc = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && !menu && onClose()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [menu, onClose])

  return (
    <aside className="lx-research kn-drawer" aria-label="Theories and calibration" style={width ? ({ '--kn-w': `${width}px` } as CSSProperties) : undefined}>
      <PaneResizer setWidth={setWidth} label="Resize the theories drawer" fixed min={420} />
      <div className="hx-agents-head lx-research-head">
        <div>
          <div className="hx-panel-title">Theories and calibration</div>
          <span className="muted small">
            {result ? `Venture’s Runlog, ${result.source}` : 'Venture’s Runlog'}
            {summary ? ` · ${relativeTime(summary.as_of)}` : ''}
          </span>
        </div>
        <button type="button" className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={onClose}>
          <Icon name="close" size={13} />
        </button>
      </div>
      <div className="view-tabs kn-tabs" role="tablist" aria-label="View" onKeyDown={tabKeys}>
        {KNOWLEDGE_TABS.map((t) => (
          <button key={t} type="button" role="tab" data-tab={t} tabIndex={tab === t ? 0 : -1} aria-selected={tab === t} className={`view-tab${tab === t ? ' is-active' : ''}`} onClick={() => setTab(t)}>
            {TAB_LABEL[t]}
            {t === 'beliefs' && summary?.flags.needs_review.length ? <span className="kn-count">{summary.flags.needs_review.length}</span> : null}
          </button>
        ))}
      </div>
      {!summary && (
        <div className={`hx-agents-empty small${failed ? ' hx-agents-error' : ' muted'}`}>
          {failed ? (
            <>
              Can’t read the theory layer: {failed}.{' '}
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void reload()}>
                Retry
              </button>
            </>
          ) : (
            'Reading Venture’s Runlog…'
          )}
        </div>
      )}
      {summary && failed && <p className="muted small kn-stale">Showing the last answer; the latest read failed: {failed}</p>}
      {summary && tab === 'theories' && <TheoriesView summary={summary} onMenu={setMenu} />}
      {summary && tab === 'calibration' && <CalibrationView summary={summary} />}
      {summary && tab === 'beliefs' && <BeliefsView beliefs={summary.beliefs} onMenu={setMenu} />}
      {summary && <ImportNote summary={summary} />}
      <ContextMenu at={menu} items={menu?.items ?? []} onClose={() => setMenu(null)} />
    </aside>
  )
}

function useListKeys<T>(rows: T[], selected: number, select: (i: number) => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>(`[data-index="${selected}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  const onKeyDown = (e: KeyboardEvent) => {
    const next = e.key === 'ArrowDown' ? selected + 1 : e.key === 'ArrowUp' ? selected - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null
    if (next === null || !rows.length) return
    e.preventDefault()
    select(Math.max(0, Math.min(rows.length - 1, next)))
  }
  return { ref, onKeyDown }
}

function TheoriesView({ summary, onMenu }: { summary: KnowledgeOverview; onMenu: (m: Menu) => void }) {
  const theories = summary.theories.filter((t) => t.status !== 'invalid')
  const [picked, setPicked] = usePersistentState<number | null>('knowledge.theory', null)
  const index = Math.max(0, theories.findIndex((t) => t.seq === picked))
  const list = useListKeys(theories, index, (i) => setPicked(theories[i]?.seq ?? null))
  if (!theories.length)
    return (
      <p className="muted small kn-empty">
        No Theories yet. An agent states a law with <Mono>trax theory</Mono> (form, parameters, the range it was fitted on, a rival), or writes one to <Mono>rs-eN/knowledge/theories/</Mono> for coord to bring in.
      </p>
    )
  const theory = theories[index]
  return (
    <>
      <div className="kn-list" role="listbox" aria-label="Theories" tabIndex={0} ref={list.ref} onKeyDown={list.onKeyDown}>
        {theories.map((t, i) => (
          <div
            key={t.id}
            role="option"
            data-index={i}
            aria-selected={i === index}
            className={`kn-row${i === index ? ' is-selected' : ''}`}
            onClick={() => setPicked(t.seq)}
            onContextMenu={(e) => {
              e.preventDefault()
              setPicked(t.seq)
              onMenu({ x: e.clientX, y: e.clientY, items: [{ label: 'Copy reference', key: 'r', run: () => copy(`theory ${t.seq}`) }, { label: 'Copy form', key: 'f', run: () => copy(t.form ?? '') }, { label: 'Copy title', key: 't', run: () => copy(t.title) }] })
            }}
          >
            <span className="kn-row-main" title={t.title}>
              <Mono>#{t.seq}</Mono> {t.title}
            </span>
            <span className="muted small kn-row-meta">
              {t.house_prior ? 'house prior' : `${t.n_predictions} pred · earned ${num(t.earned)}${t.has_rival ? '' : ' · no rival'}`}
            </span>
          </div>
        ))}
      </div>
      {theory && <TheoryLoader seq={theory.seq} title={theory.title} summary={summary} />}
    </>
  )
}

function TheoryLoader({ seq, title, summary }: { seq: number; title: string; summary: KnowledgeOverview }) {
  const { value, error, reload } = useTheory(seq)
  if (value?.ok && value.theory.seq === seq) return <TheoryDetail theory={value.theory} preds={value.predictions} summary={summary} />
  const failed = value && !value.ok ? value.error : error
  return (
    <section className="lx-section kn-detail">
      <h3 title={title}>{title}</h3>
      <p className={`small${failed ? ' hx-agents-error' : ' muted'}`}>
        {failed ? (
          <>
            Can’t read this Theory: {failed}.{' '}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void reload()}>
              Retry
            </button>
          </>
        ) : (
          'Reading its fit and predictions…'
        )}
      </p>
    </section>
  )
}

function TheoryDetail({ theory: t, preds, summary }: { theory: TheoryRow; preds: PredictionRow[]; summary: KnowledgeOverview }) {
  const params = Object.entries(t.parameters ?? {})
  return (
    <section className="lx-section kn-detail">
      <h3 title={t.title}>{t.title}</h3>
      {t.form && <code className="kn-form">{t.form}</code>}
      <dl className="kn-facts">
        {t.explains && <Fact k="Explains" v={<Mono>{t.explains}</Mono>} />}
        <Fact k="Regime" v={t.regime === null || t.regime === undefined ? '·' : typeof t.regime === 'string' ? t.regime : JSON.stringify(t.regime)} />
        <Fact k="Rivals" v={t.rivals.length ? t.rivals.map((r) => (r ? `#${r.seq} ${r.title}` : '?')).join(', ') : t.house_prior ? '·' : 'none: give it one, or nothing can be weighed against it'} />
        <Fact k="Record" v={t.house_prior ? `fitted on ${t.record?.n ?? '?'} outcomes` : `${t.record?.n_resolved ?? 0} of ${t.record?.n_predictions ?? preds.length} predictions scored · log score ${num(t.record?.logscore)} · earned ${num(t.record?.earned)}${t.record?.scorer ? ` (${t.record.scorer})` : ''}`} />
        <Fact k="Last refit" v={relativeTime(t.last_refit)} />
        {t.fit_ref && <Fact k="Fit" v={<Mono>{t.fit_ref}</Mono>} />}
      </dl>
      {params.length > 0 && !t.house_prior && (
        <table className="lx-table kn-params">
          <thead>
            <tr>
              <th>Parameter</th>
              <th>Mean</th>
              <th>90% interval</th>
            </tr>
          </thead>
          <tbody>
            {params.map(([name, p]) => (
              <tr key={name}>
                <td>
                  <Mono>{name}</Mono>
                </td>
                <td className="num">{num(p.mean, 3)}</td>
                <td className="num">{p.lo90 === undefined && p.hi90 === undefined ? '·' : `${num(p.lo90, 3)} … ${num(p.hi90, 3)}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {t.house_prior ? <PriorStrip summary={summary} /> : <LawPlotView theory={t} preds={preds} />}
      {preds.length > 0 && <PredictionTable preds={preds} />}
    </section>
  )
}

function Fact({ k, v }: { k: string; v: ReactNode }) {
  return (
    <>
      <dt className="muted small">{k}</dt>
      <dd className="small">{v}</dd>
    </>
  )
}

const W = 380
const H = 200
const M = { l: 44, r: 10, t: 10, b: 28 }

function LawPlotView({ theory, preds }: { theory: TheoryRow; preds: PredictionRow[] }) {
  const plot = lawPlot(theory, preds)
  if (!plot)
    return (
      <p className="muted small kn-empty">
        No law plot yet: no prediction or fit point states where it sits on the law’s axis. A prediction gives it as <Mono>quantity.at</Mono>, e.g. <Mono>{'{"D": 540}'}</Mono>; a fit Experiment as <Mono>config.fit_point</Mono>.
      </p>
    )
  const x = scale(plot.x, [M.l, W - M.r])
  const y = scale(plot.y, [H - M.b, M.t])
  const band = plot.curve.filter((c) => c.lo !== undefined && c.hi !== undefined)
  return (
    <figure className="kn-plot">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${theory.title} along ${plot.axis}`}>
        {ticks(plot.y).map((v) => (
          <g key={`y${v}`}>
            <line className="kn-grid" x1={M.l} x2={W - M.r} y1={y(v)} y2={y(v)} />
            <text className="kn-tick" x={M.l - 6} y={y(v)} textAnchor="end" dominantBaseline="middle">
              {v}
            </text>
          </g>
        ))}
        {ticks(plot.x).map((v) => (
          <text key={`x${v}`} className="kn-tick" x={x(v)} y={H - M.b + 14} textAnchor="middle">
            {v}
          </text>
        ))}
        <text className="kn-tick" x={W - M.r} y={H - 4} textAnchor="end">
          {plot.axis}
          {plot.unit ? ` (${plot.unit})` : ''}
        </text>
        {plot.range && <rect className="kn-range" x={x(plot.range[0])} width={Math.max(0, x(plot.range[1]) - x(plot.range[0]))} y={M.t} height={H - M.t - M.b}><title>Fitted range {plot.range[0]}–{plot.range[1]}</title></rect>}
        {band.length > 1 && <path className="kn-band" d={`M${band.map((c) => `${x(c.x)},${y(c.hi!)}`).join('L')}L${[...band].reverse().map((c) => `${x(c.x)},${y(c.lo!)}`).join('L')}Z`} />}
        {plot.curve.length > 1 && <path className="kn-curve" d={`M${plot.curve.map((c) => `${x(c.x)},${y(c.mid)}`).join('L')}`} />}
        {plot.marks.map((m, i) =>
          m.fit ? (
            <circle key={`f${i}`} className="kn-fit" cx={x(m.x)} cy={y(m.fit.value)} r={4}>
              <title>
                Fit point, Experiment #{m.fit.seq}: {m.fit.value} at {plot.axis} {m.x}
              </title>
            </circle>
          ) : m.p?.quantiles ? (
            <g key={`p${i}`} className={`kn-pred${m.outside ? ' is-outside' : ''}`}>
              <title>
                Prediction #{m.p.seq} ({m.p.made_by}) at {plot.axis} {m.x}: median {m.p.quantiles.q50}, 50% {m.p.quantiles.q25}…{m.p.quantiles.q75}, 90% {m.p.quantiles.q05}…{m.p.quantiles.q95}
                {typeof m.p.resolution?.observed === 'number' ? `; observed ${m.p.resolution.observed} (PIT ${num(m.p.resolution.pit)})` : '; not resolved yet'}
                {m.outside ? '; outside the fitted range' : ''}
              </title>
              <rect className="kn-hit" x={x(m.x) - 9} width={18} y={y(m.p.quantiles.q95)} height={Math.max(1, y(m.p.quantiles.q05) - y(m.p.quantiles.q95))} />
              <line className="kn-q90" x1={x(m.x)} x2={x(m.x)} y1={y(m.p.quantiles.q05)} y2={y(m.p.quantiles.q95)} />
              <line className="kn-q50" x1={x(m.x)} x2={x(m.x)} y1={y(m.p.quantiles.q25)} y2={y(m.p.quantiles.q75)} />
              <line className="kn-med" x1={x(m.x) - 5} x2={x(m.x) + 5} y1={y(m.p.quantiles.q50)} y2={y(m.p.quantiles.q50)} />
              {typeof m.p.resolution?.observed === 'number' && <circle className="kn-obs" cx={x(m.x)} cy={y(m.p.resolution.observed)} r={4} />}
            </g>
          ) : null
        )}
      </svg>
      <figcaption className="muted small kn-legend">
        <span className="kn-key kn-key-pred" /> prediction (thick 50%, thin 90%), dashed outside the fitted range · <span className="kn-key kn-key-obs" /> observed · <span className="kn-key kn-key-fit" /> fit point
        {plot.curve.length > 1 ? ' · line: fitted curve' : ''}
      </figcaption>
    </figure>
  )
}

function PriorStrip({ summary }: { summary: KnowledgeOverview }) {
  const prior = summary.house_prior.prior
  const bt = summary.house_prior.backtest
  if (!prior) return <p className="muted small kn-empty">Not fitted yet: it needs at least five realised outcomes.</p>
  const q = prior.quantiles
  return (
    <div className="kn-prior">
      <table className="lx-table">
        <thead>
          <tr>
            {(['q05', 'q25', 'q50', 'q75', 'q95'] as const).map((k) => (
              <th key={k}>{k}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            {(['q05', 'q25', 'q50', 'q75', 'q95'] as const).map((k) => (
              <td key={k} className="num">
                {num(q[k])}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      <p className="muted small">
        Realised {prior.quantity_kind} of {prior.n} pre-registrations, fitted {relativeTime(prior.fitted_at)}. A shrinkage target for exploratory predictions, not a calibrated forecast:
        {bt.n ? ` out of sample, its 50% interval held ${pct(bt.cover50)} of ${bt.n} outcomes and its 90% interval ${pct(bt.cover90)}, so it is wider than nominal.` : ' no out-of-sample backtest yet.'}
      </p>
    </div>
  )
}

function PredictionTable({ preds }: { preds: PredictionRow[] }) {
  return (
    <table className="lx-table kn-preds">
      <thead>
        <tr>
          <th>Prediction</th>
          <th>Median</th>
          <th>90%</th>
          <th>Observed</th>
          <th>PIT</th>
        </tr>
      </thead>
      <tbody>
        {preds.map((p) => (
          <tr key={p.id}>
            <td title={`${p.title} · registered ${p.registered}`}>
              <Mono>#{p.seq}</Mono> {p.made_by}
            </td>
            <td className="num">{num(p.quantiles?.q50)}</td>
            <td className="num">{p.quantiles ? `${num(p.quantiles.q05)} … ${num(p.quantiles.q95)}` : '·'}</td>
            <td className="num">{typeof p.resolution?.observed === 'number' ? num(p.resolution.observed) : predictionStatus(p)}</td>
            <td className="num">{num(p.resolution?.pit)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function CalibrationView({ summary }: { summary: KnowledgeOverview }) {
  const cal = summary.calibration
  const { quantile, legacy, open } = summary.counts
  return (
    <>
      {cal.all.n ? (
        <section className="lx-section">
          <h3>All quantile predictions</h3>
          <Coverage c={cal.all} />
          <PitHistogram c={cal.all} />
        </section>
      ) : (
        <p className="muted small kn-empty">
          No quantile prediction has resolved yet ({quantile} registered, {open} open). Calibration starts with the first scored one: a prediction states q05…q95 before its run, and the scorer, not the agent, reads the value.
        </p>
      )}
      <Breakdown title="By maker" rows={cal.by_source} />
      <Breakdown title="By agent" rows={cal.by_author} />
      <Breakdown title="By source" rows={cal.by_origin} />
      <Months cal={cal} />
      <section className="lx-section">
        <h3>House prior, backtested</h3>
        {summary.house_prior.backtest.n ? <Coverage c={summary.house_prior.backtest} /> : <p className="muted small">No backtest yet.</p>}
        <p className="muted small">Each outcome scored against a prior fitted only on outcomes already known when its prediction was registered.</p>
      </section>
      <p className="muted small kn-note">
        {legacy} older pre-registrations state only a lo…hi range, with no stated coverage, so they stay out of these numbers; the research audit still counts their hit rate.
      </p>
    </>
  )
}

function Coverage({ c }: { c: CalibrationSummary }) {
  const rows: [string, number | undefined, number][] = [
    ['50% interval', c.cover50, 0.5],
    ['90% interval', c.cover90, 0.9]
  ]
  return (
    <div className="kn-coverage">
      {rows.map(([label, got, nominal]) => (
        <div key={label} className="kn-cov-row" title={`${label}: ${pct(got)} of ${c.n} outcomes fell inside, against ${pct(nominal)} nominal`}>
          <span className="small">{label}</span>
          <span className="kn-cov-track">
            <span className="kn-cov-bar" style={{ transform: `scaleX(${got ?? 0})` }} />
            <span className="kn-cov-nominal" style={{ left: `${nominal * 100}%` }} />
          </span>
          <span className="small num">
            {pct(got)} <span className="muted">vs {pct(nominal)}</span>
          </span>
        </div>
      ))}
      <p className="muted small">
        n {c.n} · mean PIT {num(c.mean_pit)} · optimism {num(c.optimism)} {c.optimism !== undefined && c.optimism > 0.05 ? '(outcomes came out worse than the median predicted)' : c.optimism !== undefined && c.optimism < -0.05 ? '(outcomes came out better than predicted)' : ''} · mean log score {num(c.mean_logscore)}
      </p>
    </div>
  )
}

function PitHistogram({ c }: { c: CalibrationSummary }) {
  const hist = c.pit_hist ?? []
  if (!hist.length) return null
  const top = Math.max(...hist, (c.n || 1) / 10)
  const w = 360
  const h = 90
  const bw = w / hist.length
  const yOf = (v: number) => h - 16 - (v / top) * (h - 26)
  return (
    <figure className="kn-plot">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="PIT histogram">
        {hist.map((v, i) => (
          <rect key={i} className="kn-bar" x={i * bw + 1} width={bw - 2} y={yOf(v)} height={Math.max(0, h - 16 - yOf(v))} rx={2}>
            <title>
              PIT {i / 10}–{(i + 1) / 10}: {v} of {c.n}
            </title>
          </rect>
        ))}
        <line className="kn-uniform" x1={0} x2={w} y1={yOf(c.n / 10)} y2={yOf(c.n / 10)} />
        <text className="kn-tick" x={0} y={h - 3}>
          0
        </text>
        <text className="kn-tick" x={w} y={h - 3} textAnchor="end">
          1
        </text>
      </svg>
      <figcaption className="muted small">PIT histogram: flat at the dashed line when calibrated; piled at the ends when overconfident, in the middle when too cautious.</figcaption>
    </figure>
  )
}

function Breakdown({ title, rows }: { title: string; rows?: Record<string, CalibrationSummary> }) {
  const entries = Object.entries(rows ?? {}).filter(([, c]) => c.n)
  if (entries.length < 1) return null
  return (
    <section className="lx-section">
      <h3>{title}</h3>
      <table className="lx-table">
        <thead>
          <tr>
            <th />
            <th>n</th>
            <th>50% cov.</th>
            <th>90% cov.</th>
            <th>Optimism</th>
            <th>Log score</th>
          </tr>
        </thead>
        <tbody>
          {entries.map(([k, c]) => (
            <tr key={k}>
              <td title={k}>{k}</td>
              <td className="num">{c.n}</td>
              <td className="num">{pct(c.cover50)}</td>
              <td className="num">{pct(c.cover90)}</td>
              <td className="num">{num(c.optimism)}</td>
              <td className="num">{num(c.mean_logscore)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

function Months({ cal }: { cal: Calibration }) {
  const months = Object.entries(cal.by_month).filter(([, c]) => c.n)
  if (months.length < 2) return null
  return <Breakdown title="By month registered" rows={Object.fromEntries(months)} />
}

function BeliefsView({ beliefs, onMenu }: { beliefs: StaleBelief[]; onMenu: (m: Menu) => void }) {
  const rows = orderBeliefs(beliefs)
  const [picked, setPicked] = usePersistentState<number | null>('knowledge.belief', null)
  const index = Math.max(0, rows.findIndex((b) => b.seq === picked))
  const list = useListKeys(rows, index, (i) => setPicked(rows[i]?.seq ?? null))
  if (!rows.length) return <p className="muted small kn-empty">Nothing to review: every Belief is current with what it assumes and was cited in the last two weeks.</p>
  const b = rows[index]
  return (
    <>
      <div className="kn-list kn-list-tall" role="listbox" aria-label="Beliefs to review" tabIndex={0} ref={list.ref} onKeyDown={list.onKeyDown}>
        {rows.map((r, i) => (
          <div
            key={r.id}
            role="option"
            data-index={i}
            aria-selected={i === index}
            className={`kn-row${i === index ? ' is-selected' : ''}`}
            onClick={() => setPicked(r.seq)}
            onContextMenu={(e) => {
              e.preventDefault()
              setPicked(r.seq)
              onMenu({
                x: e.clientX,
                y: e.clientY,
                items: [
                  { label: 'Copy reference', key: 'r', run: () => copy(`belief ${r.seq}`) },
                  { label: 'Copy review command', key: 'c', run: () => copy(`trax belief ${r.seq} needs_review to false review_note to "…"`) },
                  { label: 'Copy title', key: 't', run: () => copy(r.title) }
                ]
              })
            }}
          >
            <span className="kn-row-main" title={r.title}>
              {r.needs_review && <span className="kn-flag" aria-label="Needs review" title="An assumption changed since it was last updated or reviewed" />}
              <Mono>#{r.seq}</Mono> {r.title}
            </span>
            <span className="muted small kn-row-meta" title={r.reasons.join('; ')}>
              {r.reasons[0]}
            </span>
          </div>
        ))}
      </div>
      {b && (
        <section className="lx-section kn-detail">
          <h3 title={b.title}>Belief #{b.seq}</h3>
          <p className="small">{b.title}</p>
          <dl className="kn-facts">
            <Fact k="Why" v={b.reasons.join('; ')} />
            <Fact k="Confidence" v={`stated ${num(b.stated)} · earned ${b.earned === null ? '· (no Theory behind it)' : num(b.earned)}`} />
            <Fact k="Last cited" v={b.last_cited ? relativeTime(b.last_cited) : 'never'} />
            <Fact k="Reviewed" v={b.reviewed_at ? `${relativeTime(b.reviewed_at)}${b.review_note ? `: ${b.review_note}` : ''}` : 'never'} />
            <Fact k="From" v={b.origin === 'coord' ? 'a coord research effort' : 'Venture'} />
          </dl>
        </section>
      )}
    </>
  )
}

function ImportNote({ summary }: { summary: KnowledgeOverview }) {
  const im = summary.import
  const coordFlags = Object.values(summary.flags.coord).flat()
  return (
    <p className="muted small kn-note">
      {im.at ? `Last pass ${relativeTime(im.at)}` : 'No pass yet'}
      {im.pulled ? ' · coord read' : ' · coord not read'}
      {im.errors.length ? ` · ${im.errors.length} import error${im.errors.length === 1 ? '' : 's'}: ${im.errors.slice(0, 2).join('; ')}` : ''}
      {im.shadow_disagreements.length ? ` · ${im.shadow_disagreements.length} coord score${im.shadow_disagreements.length === 1 ? '' : 's'} disagree with Runlog’s recomputation` : ''}
      {coordFlags.length ? ` · coord flags: ${coordFlags.slice(0, 3).join('; ')}` : ''}
    </p>
  )
}
