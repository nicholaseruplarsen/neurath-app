import { Fragment, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { RunLogs } from '@/components/RunLogs'
import { TrackerChart } from '@/components/TrackerChart'
import { useNow } from '@/data/chat-status'
import { usePersistentState } from '@/data/persist'
import { num } from '@/data/platform'
import { useTrackerArtifacts } from '@/data/tracker'
import {
  CHECKPOINT,
  LOGFILE,
  RUN_FOLDED_KEY,
  RUN_METRIC_QUERY_KEY,
  RUN_TAB_KEY,
  RUN_TABS,
  clock,
  count,
  elapsedLabel,
  exportCsv,
  fieldsOf,
  groupsOf,
  isRunning,
  label,
  shortKey,
  since,
  systemGroupLabel,
  systemGroups,
  systemLabel,
  useRunCurves,
  valueAt,
  type DashRun,
  type RunTab
} from '@/data/run-dashboard'
import '@/styles/run-dashboard.css'

const LINE = 'var(--merged)'
const PER_GROUP = 24
const SEGMENTS = 40
const TAB_LABEL: Record<RunTab, string> = { overview: 'Overview', metrics: 'Metrics', config: 'Config', logs: 'Logs', system: 'System', checkpoints: 'Checkpoints' }

export interface DashExtra {
  overview?: ReactNode
  config?: ReactNode
  logs?: ReactNode
  checkpoints?: ReactNode
  stats?: [string, string][]
}

export function RunDashboard({ run, trackerId, extra, noTracker, onReload }: { run: DashRun; trackerId: string | null; extra?: DashExtra; noTracker?: string; onReload?: () => void }) {
  const [tab, setTab] = usePersistentState<RunTab>(RUN_TAB_KEY, 'overview')
  const [folded, setFolded] = usePersistentState<string[]>(RUN_FOLDED_KEY, [])
  const [all, setAll] = useState<string[]>([])
  const [paused, setPaused] = useState(false)
  const [scrub, setScrub] = useState<number | null>(null)
  const live = isRunning(run.status)
  const now = useNow(live && !paused)
  const shape = useMemo(() => groupsOf(run.metrics), [run.metrics])
  const shown = (g: string, keys: string[]) => (folded.includes(g) ? [] : all.includes(g) ? keys : keys.slice(0, PER_GROUP))
  const keys = tab === 'system' ? shape.system.slice(0, 200) : tab === 'overview' ? shape.groups.flatMap(([g, k]) => shown(g, k)).slice(0, 200) : []
  const curves = useRunCurves(trackerId, keys, live, paused)
  const series = (trackerId && curves.value?.[trackerId]) || {}
  const f = fieldsOf(run)
  const last = shape.lastStep
  const at = scrub ?? last
  const end = run.end ?? (live ? now : null)
  const elapsed = run.start && end ? end - run.start : null
  const rate = elapsed && last ? last / (elapsed / 1000) : null
  const total = f.total?.value ?? null

  const move = (e: KeyboardEvent) => {
    const i = RUN_TABS.indexOf(tab)
    const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? RUN_TABS.length - 1 : null
    if (to === null) return
    e.preventDefault()
    const next = RUN_TABS[(to + RUN_TABS.length) % RUN_TABS.length]
    setTab(next)
    ;(e.currentTarget.querySelector(`[data-tab="${next}"]`) as HTMLElement | null)?.focus()
  }
  const counts: Partial<Record<RunTab, number>> = { metrics: run.metrics.length, config: Object.keys(run.params).length, system: shape.system.length }
  const chart = (k: string, sys = false) => {
    const s = series[k]
    const m = run.metrics.find((x) => x.key === k)
    const here = s ? (sys ? valueAt(s.step, s.value, Infinity) : valueAt(s.step, s.value, at)) : null
    const where = (step: number) => (sys ? `${elapsedLabel(step)} in` : `step ${count(step)}`)
    return (
      <figure key={k} className="rd-chart">
        <figcaption className="rd-chart-head">
          <span className="rd-chart-name" title={k}>
            {sys ? systemLabel(k) : shortKey(k)}
          </span>
          <span className="rd-chart-val" title={here ? `${k} at ${where(here.step)}` : undefined}>
            {here ? (here.value === null ? 'NaN' : num(here.value)) : ''}
          </span>
          <span className="rd-info" tabIndex={0} role="img" aria-label={`About ${k}`} title={`${k}\n${m ? `${count(m.points)} points, last ${m.value === null ? 'NaN' : num(m.value)} at ${where(m.step)}` : ''}${sys ? '\nSampled by rsrun every 10 s; x is time since the start' : ''}${s && m && s.step.length < m.points ? `\nDrawn from ${count(s.step.length)} points (min and max kept per bucket)` : ''}`}>
            <Icon name="info" size={12} />
          </span>
        </figcaption>
        <TrackerChart metric={sys ? systemLabel(k) : k} compact height={118} marker={sys ? null : scrub} xFormat={sys ? elapsedLabel : undefined} xName={sys ? 'time since the start' : 'step'} series={[{ id: run.id, label: run.name, color: LINE, step: s?.step ?? [], value: s?.value ?? [] }]} empty={curves.value ? undefined : curves.error ? 'Curve didn’t load' : 'Reading…'} />
      </figure>
    )
  }

  return (
    <div className="rd">
      <div className="rd-tabs" role="tablist" aria-label="Run page" onKeyDown={move}>
        {RUN_TABS.map((t) => (
          <button key={t} type="button" role="tab" data-tab={t} data-action="ui.set" aria-selected={tab === t} tabIndex={tab === t ? 0 : -1} className={`rd-tab${tab === t ? ' is-on' : ''}`} onClick={() => setTab(t)}>
            {TAB_LABEL[t]}
            {counts[t] ? <span className="rd-tab-n">{count(counts[t]!)}</span> : null}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="rd-panel" role="tabpanel" aria-label="Overview">
          <dl className="rd-fields">
            <Field label="Run ID" value={run.id} mono copy />
            <Field label="Status" value={<span className={`rd-pill is-${run.status.toLowerCase()}`}>{live && <span className="rd-dot" />}{run.status.charAt(0).toUpperCase() + run.status.slice(1).toLowerCase()}</span>} />
            <Field label="Type" value={f.type?.value} source={f.type?.key} />
            <Field label="Compute" value={f.compute?.value} source={f.compute?.key} />
            <Field label="Duration" value={clock(elapsed)} />
            <Field label="Model" value={f.model?.value} source={f.model?.key} copy />
            <Field label="Environment" value={f.env?.value} source={f.env?.key} />
            <Field label="Progress" value={last ? (total ? `${count(last)} / ${count(total)} steps` : `${count(last)} steps`) : undefined} source={total ? f.total!.key : last ? 'No total-steps param was logged' : 'No metric logs steps'} />
            <Field label="Created" value={since(run.start, now || Date.now())} title={run.start ? new Date(run.start).toLocaleString() : undefined} />
            <Field label="Completed" value={run.end ? since(run.end, now || Date.now()) : undefined} title={run.end ? new Date(run.end).toLocaleString() : live ? 'Still running' : 'No end time recorded'} />
          </dl>

          {last > 0 && total ? (
            <div className="rd-progress">
              <div className="rd-progress-head">
                <span>Training progress</span>
                <span className="muted">
                  {count(last)} / {count(total)} steps · {Math.min(100, Math.round((100 * last) / total))}%
                </span>
              </div>
              <div className="rd-segments" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={last} aria-label="Training progress">
                {Array.from({ length: SEGMENTS }, (_, i) => (
                  <span key={i} className={(i + 1) / SEGMENTS <= last / total ? 'is-on' : (i / SEGMENTS < last / total ? 'is-part' : undefined)} />
                ))}
              </div>
            </div>
          ) : null}

          {last > 0 && trackerId ? (
            <div className="rd-scrub">
              <span className="rd-scrub-step">
                Step {count(at)} / {count(total ?? last)}
              </span>
              <input type="range" data-action="local" className="rd-slider" min={0} max={last} step={1} value={at} aria-label="Step shown on every chart" onChange={(e) => setScrub(Number(e.target.value) >= last ? null : Number(e.target.value))} />
              <button type="button" className="btn btn-ghost btn-sm" data-action="local" disabled={scrub === null} title={scrub === null ? 'Already showing the latest step' : 'Follow the latest step'} onClick={() => setScrub(null)}>
                Latest
              </button>
              <span className="muted rd-rate" title={rate ? `Average over the run: ${count(last)} steps in ${clock(elapsed)}` : 'No start time, so no rate'}>
                {rate ? `${rate >= 10 ? Math.round(rate) : rate.toFixed(2)} steps/sec` : '—'}
              </span>
              <span className="cp-spacer" />
              <button type="button" className="btn btn-ghost btn-sm rd-icon" data-action="local" disabled={!live} aria-pressed={paused} aria-label={paused ? 'Resume live updates' : 'Pause live updates'} title={live ? (paused ? 'Resume live updates' : 'Pause live updates (every 5 s while running)') : 'The run has ended, so there are no live updates to pause'} onClick={() => setPaused((p) => !p)}>
                <Icon name={paused ? 'play' : 'pause'} size={14} />
              </button>
              <button type="button" className="btn btn-ghost btn-sm rd-icon" data-action="tracker.curves" aria-label="Refresh the curves" title="Read the run and its curves again now" onClick={() => { void curves.reload(); onReload?.() }}>
                <Icon name="refresh" size={14} />
              </button>
              <button type="button" className="btn btn-secondary btn-sm" data-action="local" disabled={!Object.keys(series).length} title={Object.keys(series).length ? `Save the ${Object.keys(series).length} curves shown as a CSV (metric, step, value)` : 'No curves loaded to export yet'} onClick={() => exportCsv(run.name || run.id, series)}>
                <Icon name="download" size={13} /> Export metrics
              </button>
            </div>
          ) : null}

          {curves.error && <p className="runs-warn">Curves didn’t load: {curves.error}</p>}
          {!trackerId && <p className="muted rc-none">{noTracker ?? 'No tracker run is linked, so there are no curves.'}</p>}
          {shape.groups.map(([g, ks]) => {
            const closed = folded.includes(g)
            const list = shown(g, ks)
            return (
              <section key={g} className="rd-group">
                <button type="button" className="rd-group-head" data-action="local" aria-expanded={!closed} title={closed ? `Show the ${ks.length} ${g} charts` : `Fold the ${g} charts`} onClick={() => setFolded((x) => (closed ? x.filter((y) => y !== g) : [...x, g]))}>
                  <Icon name={closed ? 'chevronRight' : 'chevronDown'} size={12} />
                  {label(g)} <span className="muted">{ks.length}</span>
                </button>
                {!closed && <div className="rd-charts">{list.map((k) => chart(k))}</div>}
                {!closed && list.length < ks.length && (
                  <button type="button" className="btn btn-ghost btn-sm" data-action="local" onClick={() => setAll((x) => [...x, g])}>
                    Show all {ks.length} {g} charts
                  </button>
                )}
              </section>
            )
          })}
          {trackerId && !shape.groups.length && <p className="muted rc-none">{shape.stats.length ? 'This run logged no per-step curves, only final values (below).' : shape.system.length ? 'This run logged no training curves. Its GPU, CPU and RAM are on the System tab, its console on Logs.' : 'This run logged no metrics yet.'}</p>}

          <Stats rows={[...shape.stats.map((m) => [m.key, m.value === null ? 'NaN' : num(m.value)] as [string, string]), ...(extra?.stats ?? []).filter(([k]) => !shape.stats.some((m) => m.key === k))]} />
          {extra?.overview}
        </div>
      )}

      {tab === 'metrics' && <MetricsTab run={run} />}

      {tab === 'config' && (
        <div className="rd-panel" role="tabpanel" aria-label="Config">
          <h3 className="rd-h">Params</h3>
          <KV rows={Object.entries(run.params).sort(([a], [b]) => a.localeCompare(b))} empty="No params logged." />
          {extra?.config}
          <h3 className="rd-h">Tags</h3>
          <KV rows={Object.entries(run.tags).sort(([a], [b]) => a.localeCompare(b))} empty="No tags." />
        </div>
      )}

      {tab === 'logs' && (
        <div className="rd-panel" role="tabpanel" aria-label="Logs">
          {trackerId && <RunLogs id={trackerId} live={live} paused={paused} start={run.start} />}
          {extra?.logs}
          {trackerId ? (
            <>
              <h3 className="rd-h">Log files</h3>
              <Files id={trackerId} match={LOGFILE} what="log files" empty="No log files among the run’s artifacts." />
            </>
          ) : (
            !extra?.logs && <p className="muted rc-none">No logs recorded for this run.</p>
          )}
        </div>
      )}

      {tab === 'system' && (
        <div className="rd-panel" role="tabpanel" aria-label="System">
          {curves.error && <p className="runs-warn">Charts didn’t load: {curves.error}</p>}
          {shape.system.length ? (
            systemGroups(shape.system).map(([g, ks]) => (
              <section key={g} className="rd-group">
                <h3 className="rd-h">
                  {systemGroupLabel(g)} <span className="muted">{ks.length}</span>
                </h3>
                <div className="rd-charts">{ks.map((k) => chart(k, true))}</div>
              </section>
            ))
          ) : (
            <p className="muted rc-none">No system metrics for this run. Runs launched with rsrun (rsrun --project &lt;experiment&gt; -- python train.py) sample GPU use, GPU memory, power, CPU and RAM every 10 s and chart them here.</p>
          )}
        </div>
      )}

      {tab === 'checkpoints' && (
        <div className="rd-panel" role="tabpanel" aria-label="Checkpoints">
          {extra?.checkpoints}
          {trackerId ? <Files id={trackerId} match={CHECKPOINT} what="checkpoints" empty="This run stored no checkpoints (.pt, .safetensors, ckpt or checkpoint files) among its artifacts." /> : !extra?.checkpoints && <p className="muted rc-none">No checkpoints recorded for this run.</p>}
        </div>
      )}
    </div>
  )
}

function Field({ label, value, source, title, mono, copy }: { label: string; value: ReactNode | undefined; source?: string; title?: string; mono?: boolean; copy?: boolean }) {
  const [done, setDone] = useState(false)
  const text = typeof value === 'string' ? value : null
  return (
    <div className="rd-field">
      <dt>{label}</dt>
      <dd title={title ?? (value === undefined ? `Not logged${source ? `: ${source}` : ''}` : `${text ?? ''}${source ? `\nFrom ${source}` : ''}`)}>
        <span className={`rd-field-v${mono ? ' rc-mono' : ''}`}>{value ?? <span className="muted">—</span>}</span>
        {copy && text && (
          <button
            type="button"
            className="rd-copy"
            data-action="local"
            aria-label={`Copy ${label}`}
            title={done ? 'Copied' : `Copy ${label}`}
            onClick={() => void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1200) })}
          >
            <Icon name={done ? 'check' : 'copy'} size={12} />
          </button>
        )}
      </dd>
    </div>
  )
}

function Stats({ rows }: { rows: [string, string][] }) {
  const [all, setAll] = useState(false)
  if (!rows.length) return null
  const shown = all ? rows : rows.slice(0, 48)
  return (
    <section className="rd-group">
      <h3 className="rd-h">
        Final values <span className="muted">{rows.length}</span>
      </h3>
      <div className="rd-stats">
        {shown.map(([k, v]) => (
          <div key={k} className="rd-stat" title={`${k} = ${v}`}>
            <span className="rd-stat-k">{k.replace(/^summary\./, '')}</span>
            <span className="rd-stat-v">{v}</span>
          </div>
        ))}
      </div>
      {shown.length < rows.length && (
        <button type="button" className="btn btn-ghost btn-sm" data-action="local" onClick={() => setAll(true)}>
          Show all {rows.length}
        </button>
      )}
    </section>
  )
}

function MetricsTab({ run }: { run: DashRun }) {
  const [q, setQ] = usePersistentState<string>(RUN_METRIC_QUERY_KEY, '')
  const needle = q.trim().toLowerCase()
  const rows = needle ? run.metrics.filter((m) => m.key.toLowerCase().includes(needle)) : run.metrics
  return (
    <div className="rd-panel" role="tabpanel" aria-label="Metrics">
      <input className="input input-sm rd-filter" placeholder={`Filter ${run.metrics.length} metrics`} value={q} aria-label="Filter metrics by name" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQ('')} />
      {rows.length ? (
        <table className="rc-table rd-table">
          <thead>
            <tr>
              <th>metric</th>
              <th className="rc-num">latest</th>
              <th className="rc-num">step</th>
              <th className="rc-num">points</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.key}>
                <td title={m.key}>{m.key}</td>
                <td className="rc-num">{m.value === null ? 'NaN' : num(m.value)}</td>
                <td className="rc-num">{count(m.step)}</td>
                <td className="rc-num">{count(m.points)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted rc-none">{run.metrics.length ? `No metric matches “${q}”.` : 'This run logged no metrics.'}</p>
      )}
    </div>
  )
}

function Files({ id, match, what, empty }: { id: string; match: RegExp; what: string; empty: string }) {
  const a = useTrackerArtifacts(id)
  if (!a.value)
    return (
      <p className={a.error ? 'cp-error' : 'muted rc-none'}>
        {a.error ? (
          <>
            Can’t list the {what}: {a.error}{' '}
            <button type="button" className="wr-link" onClick={() => void a.reload()}>
              Try again
            </button>
          </>
        ) : (
          `Listing the run’s ${what}…`
        )}
      </p>
    )
  const files = a.value.files.filter((x) => match.test(x.path))
  return files.length ? <KV rows={files.map((x) => [x.path, size(x.bytes)])} empty="" /> : <p className="muted rc-none">{empty}</p>
}

const size = (b: number) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : b < 1073741824 ? `${(b / 1048576).toFixed(1)} MB` : `${(b / 1073741824).toFixed(2)} GB`)

export function KV({ rows, empty }: { rows: [string, string][]; empty: string }) {
  if (!rows.length) return <p className="muted rc-none">{empty}</p>
  return (
    <dl className="rc-kv">
      {rows.map(([k, v]) => (
        <Fragment key={k}>
          <dt title={k}>{k}</dt>
          <dd title={v}>{v}</dd>
        </Fragment>
      ))}
    </dl>
  )
}
