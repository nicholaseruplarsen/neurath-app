import { Fragment, useState } from 'react'
import { RunDashboard, type DashExtra } from '@/components/RunDashboard'
import { duration, jsonValue, num, short, titleOf, trackerIdOf, useCard, when } from '@/data/platform'
import { toMs, type DashRun } from '@/data/run-dashboard'
import { openTrackerRun, useTrackerRun } from '@/data/tracker'
import type { Gate, Prediction, RunCard } from '../../../shared/platform'

export function GateBadge({ name, gate, compact }: { name: string; gate: Gate | boolean | null | undefined; compact?: boolean }) {
  const pass = typeof gate === 'boolean' ? gate : gate?.pass
  const reasons = typeof gate === 'object' && gate ? (gate.reasons ?? []) : []
  const state = pass === undefined || pass === null ? 'unknown' : pass ? 'pass' : 'fail'
  const title =
    state === 'unknown' ? `Gate ${name}: not judged for this card` : state === 'pass' ? `Gate ${name} passes` : `Gate ${name} would refuse${reasons.length ? `: ${reasons.join('; ')}` : ''}`
  return (
    <span className={`rc-gate is-${state}`} title={title}>
      {name}
      {!compact && <> {state === 'pass' ? 'pass' : state === 'fail' ? 'fails' : '—'}</>}
    </span>
  )
}

export function RunCardView({ id }: { id: string }) {
  const card = useCard(id)
  const c = card.value
  if (!c)
    return (
      <div className="rc-detail">
        <p className={card.error ? 'cp-error' : 'cp-empty muted'} role={card.error ? 'alert' : 'status'}>
          {card.error ? (
            <>
              Can’t read run {id}’s card: {card.error}{' '}
              <button type="button" className="wr-link" onClick={() => void card.reload()}>
                Try again
              </button>
            </>
          ) : (
            `Reading run ${id}’s card…`
          )}
        </p>
      </div>
    )
  return <CardBody card={c} />
}

function CardBody({ card: c }: { card: RunCard }) {
  const tid = trackerIdOf(c)
  const tracked = useTrackerRun(tid)
  const fromCard: DashRun = {
    id: c.run_id,
    name: titleOf(c),
    status: c.status,
    start: toMs(c.started),
    end: toMs(c.ended),
    params: Object.fromEntries(Object.entries(c.config ?? {}).map(([k, v]) => [k, jsonValue(v)])),
    tags: {},
    metrics: []
  }
  return (
    <div className="rc-detail">
      <header className="rc-head">
        <div className="rc-head-main">
          <h2 className="rc-title" title={c.title}>
            <span className="rc-id">{c.run_id}</span> {titleOf(c)}
          </h2>
          <p className="rc-meta muted">
            {c.project}
            {c.effort ? ` / ${c.effort}` : ''} · <span className={`rc-status is-${c.status}`}>{c.status}</span> · started {when(c.started)} · {duration(c.started, c.ended, c.wall_s)}
            {typeof c.cost_usd === 'number' ? ` · $${c.cost_usd.toFixed(2)}` : ''}
            {typeof c.exit === 'number' ? ` · exit ${c.exit}` : ''}
          </p>
        </div>
        <div className="rc-gates">
          <GateBadge name="A" gate={c.gates?.a} />
          <GateBadge name="B" gate={c.gates?.b} />
        </div>
      </header>
      <div className="rc-links">
        {tid ? (
          <button type="button" className="wr-link" data-action="ui.openTrackerRun" title={`Open run ${tid} in Research › Tracker`} onClick={() => openTrackerRun(tid)}>
            Open in Experiments →
          </button>
        ) : (
          <span className="muted" title="The card links no tracker run (links.tracker_run_id or links.mlflow_run_id)">No tracker run</span>
        )}
        {c.code?.commit_url && (
          <a href={c.code.commit_url} target="_blank" rel="noreferrer" title={c.code.commit_url}>
            Commit ↗
          </a>
        )}
        {c.links?.ticket && <span title="The run’s ticket">ticket {c.links.ticket}</span>}
        {c.links?.kb_post && <span title="Its knowledge-base post">post {c.links.kb_post}</span>}
        <span className="muted rc-sha" title={`Card ${c.card_sha256}, built ${c.built}`}>
          card {short(c.card_sha256, 8)} · built {when(c.built)}
        </span>
      </div>

      <RunDashboard
        run={tracked.value ?? fromCard}
        trackerId={tracked.value ? tracked.value.id : null}
        onReload={() => void tracked.reload()}
        noTracker={!tid ? 'This card links no tracker run, so there are no curves.' : tracked.error ? `Can’t read tracker run ${tid.slice(0, 8)}: ${tracked.error}` : `Reading run ${tid.slice(0, 8)} from the tracker…`}
        extra={cardExtra(c)}
      />
    </div>
  )
}

const cardExtra = (c: RunCard): DashExtra => ({
  stats: Object.entries(c.metrics ?? {}).map(([k, v]) => [k, typeof v === 'number' ? num(v) : jsonValue(v)] as [string, string]),
  overview: <CardOverview c={c} />,
  config: <CardConfig c={c} />,
  logs: c.log_tail ? <pre className="rc-log">{c.log_tail}</pre> : undefined,
  checkpoints: c.artifacts?.length ? <CardArtifacts c={c} /> : undefined
})

export function CardOverview({ c }: { c: RunCard }) {
  const preds = c.predictions ?? []
  return (
            <>
              <Section title={`Predicted vs observed${preds.length ? ` (${preds.length})` : ''}`}>
                {preds.length ? <Predictions preds={preds} /> : <p className="muted rc-none">This run registered no predictions.</p>}
              </Section>
              {(c.gates?.a?.reasons?.length || c.gates?.b?.reasons?.length) ? (
                <Section title="Why the gates refuse">
                  <ul className="rc-reasons">
                    {(['a', 'b'] as const).flatMap((g) => (c.gates?.[g]?.reasons ?? []).map((r) => <li key={`${g}${r}`}><b>{g.toUpperCase()}</b> {r}</li>))}
                  </ul>
                </Section>
              ) : null}
            </>
  )
}

export function CardArtifacts({ c }: { c: RunCard }) {
  return (
            <table className="rc-table">
              <tbody>
                {(c.artifacts ?? []).map((a) => (
                  <tr key={a.path}>
                    <td title={a.uri ?? a.path}>{a.path}</td>
                    <td className="rc-mono" title={a.sha256 ?? ''}>{short(a.sha256, 12)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
  )
}

export function CardConfig({ c }: { c: RunCard }) {
  return (
    <>
      <Section title="Code, environment and data">
        <KV
          rows={[
            ['repo', c.code?.repo],
            ['commit', c.code?.commit],
            ['remote', c.code?.remote_url],
            ['dirty', c.code?.dirty],
            ['backed up', c.code?.backed_up === undefined ? undefined : `${jsonValue(c.code?.backed_up)}${c.code?.backed_up_checked ? ` (checked ${c.code.backed_up_checked})` : ''}`],
            ['config committed', c.code?.config_committed],
            ['source', c.source ? `${c.source.kind ?? ''} ${c.source.ref ?? ''}`.trim() : undefined],
            ['machine', c.machine],
            ['backend', c.backend],
            ['seed', c.seed],
            ...Object.entries(c.env ?? {}).map(([k, v]) => [`env ${k}`, v] as [string, unknown]),
            ['evaluator', c.evaluator?.stamp],
            ['binding notes', c.evaluator?.binding_notes]
          ]}
        />
        {c.data?.length ? (
          <table className="rc-table">
            <thead>
              <tr>
                <th>data</th>
                <th>version</th>
                <th>manifest md5</th>
              </tr>
            </thead>
            <tbody>
              {c.data.map((d, i) => (
                <tr key={`${d.name}${i}`}>
                  <td>{d.name ?? '—'}</td>
                  <td>{d.version ?? '—'}</td>
                  <td className="rc-mono">{short(d.manifest_md5, 12)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted rc-none">No data manifests recorded.</p>
        )}
      </Section>
    </>
  )
}


function Section({ title, children, closed }: { title: string; children: React.ReactNode; closed?: boolean }) {
  return (
    <details className="rc-section" open={!closed}>
      <summary>{title}</summary>
      {children}
    </details>
  )
}

function KV({ rows, empty }: { rows: [string, unknown][]; empty?: string }) {
  const shown = rows.filter(([, v]) => v !== undefined)
  if (!shown.length) return empty ? <p className="muted rc-none">{empty}</p> : null
  return (
    <dl className="rc-kv">
      {shown.map(([k, v]) => (
        <Fragment key={k}>
          <dt>{k}</dt>
          <dd title={jsonValue(v)}>{jsonValue(v)}</dd>
        </Fragment>
      ))}
    </dl>
  )
}

const Q = ['q05', 'q25', 'q50', 'q75', 'q95'] as const

function Predictions({ preds }: { preds: Prediction[] }) {
  const [all, setAll] = useState(false)
  const shown = all ? preds : preds.slice(0, 40)
  const resolved = preds.filter((p) => typeof p.observed === 'number')
  const inside = resolved.filter((p) => p.quantiles && p.observed! >= p.quantiles.q05 && p.observed! <= p.quantiles.q95).length
  return (
    <>
      <p className="muted rc-none">
        {resolved.length} of {preds.length} resolved
        {resolved.length ? ` · ${inside} inside their 90% interval (${Math.round((100 * inside) / resolved.length)}%, 90% if calibrated)` : ''}
      </p>
      <table className="rc-table rc-preds">
        <thead>
          <tr>
            <th>prediction</th>
            <th>quantity</th>
            <th className="rc-band-head" title="Bar: the 5–95% interval, box: 25–75%, tick: median, dot: observed">
              5% · 50% · 95% · observed
            </th>
            <th title="Probability integral transform: where the observation fell in the predicted distribution">PIT</th>
            <th title="Interval score of the 90% interval (lower is better)">IS90</th>
            <th>verdict</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((p) => (
            <tr key={`${p.seq}`}>
              <td title={p.title ?? p.coord_id ?? ''}>{p.coord_id ?? `#${p.seq}`}</td>
              <td>{p.quantity_key ?? '—'}</td>
              <td>
                <Band p={p} />
              </td>
              <td className="rc-num">{num(p.pit)}</td>
              <td className="rc-num">{num(p.is90)}</td>
              <td>{p.verdict ?? (p.status ? <span className="muted">{p.status}</span> : '—')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {preds.length > shown.length && (
        <button type="button" className="btn btn-ghost btn-sm" data-action="local" onClick={() => setAll(true)}>
          Show all {preds.length}
        </button>
      )}
    </>
  )
}

function Band({ p }: { p: Prediction }) {
  const q = p.quantiles
  if (!q || Q.some((k) => typeof q[k] !== 'number')) return <span className="muted">no quantiles</span>
  const obs = typeof p.observed === 'number' ? p.observed : null
  const lo = Math.min(q.q05, obs ?? q.q05)
  const hi = Math.max(q.q95, obs ?? q.q95)
  const span = hi - lo || 1
  const x = (v: number) => `${4 + ((v - lo) / span) * 92}%`
  const outside = obs !== null && (obs < q.q05 || obs > q.q95)
  return (
    <span className="rc-band" title={`5% ${num(q.q05)} · 25% ${num(q.q25)} · 50% ${num(q.q50)} · 75% ${num(q.q75)} · 95% ${num(q.q95)}${obs !== null ? ` · observed ${num(obs)}` : ' · not observed yet'}`}>
      <svg width="100%" height="12" aria-hidden>
        <line x1={x(q.q05)} x2={x(q.q95)} y1="6" y2="6" className="rc-band-line" />
        <rect x={x(q.q25)} width={`${((q.q75 - q.q25) / span) * 92}%`} y="2" height="8" className="rc-band-box" />
        <line x1={x(q.q50)} x2={x(q.q50)} y1="1" y2="11" className="rc-band-mid" />
        {obs !== null && <circle cx={x(obs)} cy="6" r="2.6" className={outside ? 'rc-band-obs is-out' : 'rc-band-obs'} />}
      </svg>
    </span>
  )
}
