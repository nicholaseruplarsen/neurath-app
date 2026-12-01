import { useMemo, useState } from 'react'
import { TrackerChart } from '@/components/TrackerChart'
import { num, when } from '@/data/platform'
import { colorOf, metricMatcher, openTrackerRun, useTrackerCurves, useTrackerMany, type ManyRun } from '@/data/tracker'
import type { TrackerRun } from '../../../shared/tracker'
import '@/styles/tracker.css'

const ROWS_SHOWN = 24
const CHARTS_SHOWN = 6

function parse(source: string): { ids: string[]; metrics: string[]; title: string | null } {
  const out = { ids: [] as string[], metrics: [] as string[], title: null as string | null }
  for (const line of source.split('\n')) {
    const m = line.match(/^\s*(ids?|runs?|metrics?|title)\s*:\s*(.*)$/i)
    if (!m) continue
    const key = m[1].toLowerCase()
    const list = m[2].split(',').map((x) => x.trim()).filter(Boolean)
    if (key.startsWith('id') || key.startsWith('run')) out.ids.push(...list)
    else if (key.startsWith('metric')) out.metrics.push(...list)
    else out.title = m[2].trim() || null
  }
  return out
}

const isRun = (r: ManyRun): r is TrackerRun => !('error' in r)

export function RunsBlock({ source }: { source: string }) {
  const spec = useMemo(() => parse(source), [source])
  const many = useTrackerMany(spec.ids)
  const [allRows, setAllRows] = useState(false)
  const [allCharts, setAllCharts] = useState(false)
  const runs = (many.value ?? []).filter(isRun)
  const missing = (many.value ?? []).filter((r): r is { id: string; error: string } => !isRun(r))
  const match = useMemo(() => metricMatcher(spec.metrics), [spec.metrics])
  const keys = useMemo(() => {
    const all = new Set<string>()
    for (const r of runs) for (const m of r.metrics) if (!spec.metrics.length || match(m.key)) all.add(m.key)
    const order = spec.metrics.length ? spec.metrics : []
    return [...all].sort((a, b) => {
      const ia = order.findIndex((p) => metricMatcher([p])(a))
      const ib = order.findIndex((p) => metricMatcher([p])(b))
      return ia - ib || a.localeCompare(b)
    })
  }, [runs.map((r) => `${r.id}:${r.metrics.length}`).join(','), spec.metrics.join(',')])
  const curved = keys.filter((k) => runs.some((r) => (r.metrics.find((m) => m.key === k)?.points ?? 0) > 1))
  const charted = allCharts ? curved.slice(0, 60) : curved.slice(0, CHARTS_SHOWN)
  const curves = useTrackerCurves(runs.map((r) => r.id), charted)
  const rows = allRows ? keys : keys.slice(0, ROWS_SHOWN)
  if (!spec.ids.length) return <p className="nb-error">This runs block names no runs: add a line like `ids: 1e59865d…`.</p>
  return (
    <figure className="tk-block">
      <figcaption className="tk-block-head">
        <span className="tk-block-title">{spec.title ?? `${spec.ids.length} run${spec.ids.length === 1 ? '' : 's'} from the tracker`}</span>
      </figcaption>
      {!many.value ? (
        <p className={many.error ? 'nb-error' : 'nb-loading'}>{many.error ? `Can’t read the runs: ${many.error}` : 'Reading the runs from the tracker copy…'}</p>
      ) : (
        <>
          {missing.map((m) => (
            <p key={m.id} className="nb-error">
              Run {m.id}: {m.error}
            </p>
          ))}
          {runs.length > 0 && (
            <div className="tk-table-wrap tk-block-table" tabIndex={0} aria-label="Runs and their final metric values">
              <table className="tk-table">
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="tk-th">Metric (final step)</span>
                    </th>
                    {runs.map((r, i) => (
                      <th key={r.id} scope="col">
                        <button type="button" className="tk-th" data-action="ui.openTrackerRun" title={`Open run ${r.id} in Research › Tracker`} onClick={() => openTrackerRun(r.id)}>
                          {runs.length > 1 && <span className="tk-swatch" style={{ background: colorOf(i) }} />}
                          <span className="tk-th-label">
                            <span className="rc-id">{r.id.slice(0, 8)}</span> {r.name}
                          </span>
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr className="tk-block-meta">
                    <td className="muted">Run</td>
                    {runs.map((r) => (
                      <td key={r.id} className="muted" title={`${r.expName} · started ${when(r.start)}`}>
                        <span className={`rc-status is-${r.status.toLowerCase()}`}>{r.status.toLowerCase()}</span> {r.expName}
                        {r.commitUrl ? (
                          <>
                            {' · '}
                            <a href={r.commitUrl} target="_blank" rel="noreferrer" title={r.commitUrl}>
                              {(r.commit ?? '').slice(0, 7)} ↗
                            </a>
                          </>
                        ) : r.commit ? (
                          ` · ${r.commit.slice(0, 7)}`
                        ) : null}
                      </td>
                    ))}
                  </tr>
                  {rows.map((k) => (
                    <tr key={k}>
                      <td className="tk-name" title={k}>
                        {k}
                      </td>
                      {runs.map((r) => {
                        const m = r.metrics.find((x) => x.key === k)
                        return (
                          <td key={r.id} className="tk-num" title={m ? `${k} = ${m.value === null ? 'NaN' : m.value} at step ${m.step} (${m.points} point${m.points === 1 ? '' : 's'})` : `${r.name} didn’t log ${k}`}>
                            {m ? (m.value === null ? 'NaN' : num(m.value)) : ''}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {runs.length > 0 && !keys.length && <p className="muted rc-none">{spec.metrics.length ? `None of these runs logged ${spec.metrics.join(', ')}.` : 'These runs logged no metrics.'}</p>}
          {keys.length > rows.length && (
            <button type="button" className="btn btn-ghost btn-sm" data-action="local" onClick={() => setAllRows(true)}>
              Show all {keys.length} metrics
            </button>
          )}
          {charted.length > 0 && (
            <div className="tk-charts tk-block-charts">
              {charted.map((k) => (
                <figure key={k} className="tk-chart">
                  <figcaption className="tk-chart-head" title={k}>
                    {k}
                  </figcaption>
                  <TrackerChart metric={k} series={runs.map((r, i) => ({ id: r.id, label: r.name, color: colorOf(i), step: curves.value?.[r.id]?.[k]?.step ?? [], value: curves.value?.[r.id]?.[k]?.value ?? [] }))} empty={curves.value ? undefined : 'Reading the curve…'} />
                </figure>
              ))}
            </div>
          )}
          {curved.length > charted.length && (
            <button type="button" className="btn btn-ghost btn-sm" data-action="local" onClick={() => setAllCharts(true)}>
              Show all {curved.length} curves
            </button>
          )}
          {runs.length > 0 && !curved.length && keys.length > 0 && <p className="muted rc-none">Each metric here has a single point (the final step), so there are no curves to draw.</p>}
        </>
      )}
    </figure>
  )
}
