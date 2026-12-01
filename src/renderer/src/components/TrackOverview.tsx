import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent } from 'react'
import { ContextMenu } from '@/components/ContextMenu'
import type { MenuItem } from '@/data/menu'
import { usePersistentState } from '@/data/persist'
import { num } from '@/data/platform'
import { TRACKER_OVERVIEW_BY_KEY, TRACKER_OVERVIEW_METRICS_KEY, TRACKER_OVERVIEW_OPEN_KEY, colorOf, openTrackerRun, useTrackerOverview } from '@/data/tracker'
import type { TrackerOverview, TrackerRunRow, TrackerSeries } from '../../../shared/tracker'
import '@/styles/track-overview.css'

const H = 116
const PAD = { l: 44, r: 10, t: 8, b: 18 }
const SUGGEST = 2

const stepLabel = (v: number) => {
  const a = Math.abs(v)
  const cut = (x: number) => String(Number(x.toPrecision(3)))
  return a >= 1e9 ? `${cut(v / 1e9)}B` : a >= 1e6 ? `${cut(v / 1e6)}M` : a >= 1e4 ? `${cut(v / 1e3)}k` : num(v)
}
const MAX_SHOWN = 8

const runLabel =(r: Pick<TrackerRunRow, 'id' | 'name'>) => r.name || r.id.slice(0, 8)

type Point = { id: string; x: number; y: number; step: number; value: number }
type Hit = { run: TrackerRunRow; step: number | null; value: number; px: number; py: number; group: string | null }

function ticks(lo: number, hi: number, n = 3): number[] {
  if (!(hi > lo)) return [lo]
  const raw = (hi - lo) / n
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw
  const out: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)))
  return out
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(480)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => el.clientWidth > 0 && setW(Math.round(el.clientWidth))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return { ref, w }
}

const finite = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const lastOf = (s: TrackerSeries | undefined): number | null => {
  if (!s) return null
  for (let i = s.value.length - 1; i >= 0; i--) if (finite(s.value[i])) return s.value[i] as number
  return null
}

export function TrackOverview({ selection, rows, picked, togglePick }: { selection: string; rows: TrackerRunRow[]; picked: string[]; togglePick: (id: string) => void }) {
  const [open, setOpen] = usePersistentState<boolean>(TRACKER_OVERVIEW_OPEN_KEY, true)
  const [chosen, setChosen] = usePersistentState<Record<string, string[]>>(TRACKER_OVERVIEW_METRICS_KEY, {})
  const [bySel, setBySel] = usePersistentState<Record<string, string>>(TRACKER_OVERVIEW_BY_KEY, {})
  const custom = chosen[selection] ?? null
  const ov = useTrackerOverview(selection, custom, open)
  const data = ov.value
  const shown = (custom ?? data?.auto ?? []).filter((k) => !data || data.metrics.some((m) => m.key === k))
  const by = bySel[selection] ?? data?.params[0]?.key ?? ''
  const runs = rows.filter((r) => !r.cardOnly && data?.runs[r.id])
  const pickedHere = runs.filter((r) => picked.includes(r.id)).map((r) => r.id)
  const setShown = (keys: string[]) => setChosen((c) => ({ ...c, [selection]: keys.slice(0, MAX_SHOWN) }))
  const toggle = (k: string) => setShown(shown.includes(k) ? shown.filter((x) => x !== k) : [...shown, k])
  const groups = useMemo(() => {
    if (!by || !data) return null
    const plotted = runs.filter((r) => shown.some((k) => data.runs[r.id]?.series[k]))
    const vals = [...new Set(plotted.map((r) => data.runs[r.id]?.params[by] ?? 'unset'))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    return new Map(vals.map((v, i) => [v, colorOf(i)]))
  }, [by, data, runs.map((r) => r.id).join(','), shown.join('|')])
  const groupOf = (id: string): string | null => (by && data ? (data.runs[id]?.params[by] ?? 'unset') : null)
  const colour = (r: TrackerRunRow, i: number) => (groups ? (groups.get(groupOf(r.id) ?? 'unset') ?? colorOf(0)) : colorOf(i))
  const suggested = (data?.metrics ?? []).filter((m) => !shown.includes(m.key)).slice(0, Math.max(0, SUGGEST - Math.max(0, shown.length - 3)))
  return (
    <section className={`tk-ov${open ? ' is-open' : ''}`} aria-label="Metrics across runs">
      <div className="tk-ov-head">
        <button type="button" className="tk-ov-fold" aria-expanded={open} data-action="local" title={open ? 'Fold the chart strip shut' : 'Show the track’s metrics across its runs'} onClick={() => setOpen(!open)}>
          <span className={`tk-fold${open ? ' is-open' : ''}`} aria-hidden>
            ▸
          </span>
          Across runs
        </button>
        {open && data && (
          <>
            <span className="tk-ov-pills" role="group" aria-label="Metrics shown">
              {shown.map((k) => (
                <button key={k} type="button" className="tk-ov-pill is-on" aria-pressed data-action="local" disabled={shown.length === 1} title={shown.length === 1 ? `${k}: at least one metric stays shown; add another first` : `${k}: click to hide it`} onClick={() => toggle(k)}>
                  {k}
                </button>
              ))}
              {suggested.map((m) => (
                <button key={m.key} type="button" className="tk-ov-pill" aria-pressed={false} data-action="local" disabled={shown.length >= MAX_SHOWN} title={shown.length >= MAX_SHOWN ? `At most ${MAX_SHOWN} metrics at once; hide one first` : `${m.key}: logged by ${m.runs} runs${m.multi ? ', as a curve' : ', one value each'}; click to add it`} onClick={() => toggle(m.key)}>
                  + {m.key}
                </button>
              ))}
              <MetricPicker data={data} shown={shown} toggle={toggle} />
            </span>
            <span className="cp-spacer" />
            <label className="tk-ov-by" title="Colour lines and group single values by a param that differs between runs">
              <span className="muted">Colour by</span>
              <select className="input input-sm" value={by} onChange={(e) => setBySel((b) => ({ ...b, [selection]: e.target.value }))} aria-label="Colour and group runs by">
                <option value="">each run</option>
                {data.params.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.key} ({p.values})
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="btn btn-ghost btn-sm" data-action="local" disabled={!custom && bySel[selection] === undefined} title={custom || bySel[selection] !== undefined ? 'Go back to the metrics and colouring picked for this track automatically' : 'Already the automatic metrics and colouring'} onClick={() => { setChosen((c) => { const { [selection]: _a, ...rest } = c; return rest }); setBySel((b) => { const { [selection]: _b, ...rest } = b; return rest }) }}>
              Reset
            </button>
          </>
        )}
      </div>
      {open && (
        <div className="tk-ov-body">
          {ov.error && (
            <p className="runs-warn" role="alert">
              {data ? 'Showing the last answer; the newest read failed: ' : 'Can’t read the metrics across runs: '}
              {ov.error}{' '}
              <button type="button" className="wr-link" onClick={() => void ov.reload()}>
                Try again
              </button>
            </p>
          )}
          {!data ? (
            !ov.error && <p className="muted small tk-ov-wait">Reading the runs’ metrics…</p>
          ) : !data.metrics.length ? (
            <p className="muted small tk-ov-wait">No run in this track logged a metric yet; charts appear once one does.</p>
          ) : (
            <>
              {(groups || pickedHere.length > 0) && (
                <div className="tk-ov-legend muted small">
                  {groups &&
                    [...groups.entries()].map(([v, c]) => (
                      <span key={v} className="tk-ov-key" title={`${by} = ${v}: ${runs.filter((r) => groupOf(r.id) === v).length} runs`}>
                        <span className="tk-swatch" style={{ background: c }} />
                        {v}
                      </span>
                    ))}
                  {pickedHere.length > 0 && <span className="tk-ov-note">Highlighting the {pickedHere.length} ticked {pickedHere.length === 1 ? 'run' : 'runs'}</span>}
                </div>
              )}
              <div className="tk-ov-charts">
                {shown.map((k) => {
                  const meta = data.metrics.find((m) => m.key === k)
                  const have = runs.filter((r) => data.runs[r.id]?.series[k])
                  return (
                    <figure key={k} className="tk-chart tk-ov-chart">
                      <figcaption className="tk-chart-head" title={`${k}: ${have.length} of ${runs.length} shown runs logged it${meta?.multi ? '' : '; one value per run'}`}>
                        {k} <span className="muted">· {have.length} runs</span>
                      </figcaption>
                      {!have.length ? (
                        <p className="tk-chart-empty muted">{ov.value && custom?.includes(k) && !Object.values(data.runs).some((x) => x.series[k]) ? 'Reading this metric…' : `None of the shown runs logged ${k}.`}</p>
                      ) : meta?.multi ? (
                        <Lines metric={k} runs={have} data={data} colour={colour} groupOf={groupOf} picked={pickedHere} togglePick={togglePick} isPicked={(id) => picked.includes(id)} />
                      ) : (
                        <Dots metric={k} runs={have} data={data} colour={colour} groupOf={groupOf} by={by} picked={pickedHere} togglePick={togglePick} isPicked={(id) => picked.includes(id)} />
                      )}
                    </figure>
                  )
                })}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}

function MetricPicker({ data, shown, toggle }: { data: TrackerOverview; shown: string[]; toggle: (k: string) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: MouseEvent) => !box.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('mousedown', off)
    return () => window.removeEventListener('mousedown', off)
  }, [open])
  const list = data.metrics.filter((m) => !q || m.key.toLowerCase().includes(q.toLowerCase())).slice(0, 300)
  return (
    <span className="tk-cols">
      <button ref={button} type="button" className="tk-ov-pill tk-ov-more" aria-expanded={open} data-action="local" title={`Pick any of the ${data.metrics.length} metrics this track’s runs logged`} onClick={() => setOpen((o) => !o)}>
        More metrics…
      </button>
      {open && (
        <div ref={box} className="tk-cols-pop" role="dialog" aria-label="Choose metrics" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); button.current?.focus() } }}>
          <input autoFocus className="input input-sm mlf-search" type="search" data-action="local" placeholder={`Filter ${data.metrics.length} metrics`} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter metrics" />
          <div className="tk-cols-list">
            {list.map((m) => {
              const on = shown.includes(m.key)
              const off = on ? shown.length === 1 : shown.length >= MAX_SHOWN
              return (
                <label key={m.key} className="tk-cols-row" title={off ? (on ? 'At least one metric stays shown' : `At most ${MAX_SHOWN} metrics at once; hide one first`) : m.key}>
                  <input type="checkbox" checked={on} disabled={off} onChange={() => toggle(m.key)} />
                  <span className="tk-cols-kind muted">{m.multi ? 'curve' : 'value'}</span>
                  <span className="tk-cols-name">{m.key}</span>
                  <span className="muted tk-cols-n">{m.runs}</span>
                </label>
              )
            })}
            {!list.length && <p className="muted rc-none">No metric matches.</p>}
          </div>
        </div>
      )}
    </span>
  )
}

type PlotProps = {
  metric: string
  runs: TrackerRunRow[]
  data: TrackerOverview
  colour: (r: TrackerRunRow, i: number) => string
  groupOf: (id: string) => string | null
  picked: string[]
  togglePick: (id: string) => void
  isPicked: (id: string) => boolean
}

function usePlotActions(order: TrackerRunRow[], isPicked: (id: string) => boolean, togglePick: (id: string) => void) {
  const [hover, setHover] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; run: TrackerRunRow } | null>(null)
  const key = (e: KeyboardEvent) => {
    const i = order.findIndex((r) => r.id === hover)
    const go = (j: number) => order.length && setHover(order[(j + order.length) % order.length].id)
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') go(i + 1)
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') go(i < 0 ? -1 : i - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(order.length - 1)
    else if (e.key === 'Enter' && hover) openTrackerRun(hover)
    else if (e.key === ' ' && hover) togglePick(hover)
    else if (e.key === 'Escape' && hover) setHover(null)
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  const items = (r: TrackerRunRow): MenuItem[] => [
    { label: 'Open', key: 'o', run: () => openTrackerRun(r.id) },
    { label: isPicked(r.id) ? 'Untick in the table' : 'Tick in the table', key: 't', run: () => togglePick(r.id) },
    { label: 'Copy Run ID', key: 'c', run: () => navigator.clipboard.writeText(r.id) },
    { label: 'Copy Run Name', run: () => navigator.clipboard.writeText(runLabel(r)) }
  ]
  const onMenu = (e: ReactMouseEvent, r: TrackerRunRow | undefined) => {
    e.preventDefault()
    if (r) setMenu({ at: { x: e.clientX, y: e.clientY }, run: r })
  }
  const menuEl = <ContextMenu at={menu?.at ?? null} items={menu ? items(menu.run) : []} onClose={() => setMenu(null)} label="Run menu" />
  return { hover, setHover, key, onMenu, menuEl }
}

function Tip({ hit, w, metric, by }: { hit: Hit; w: number; metric: string; by?: string }) {
  return (
    <div className={`tk-tip tk-ov-tip${hit.px > w * 0.6 ? ' is-left' : ''}`} style={{ left: `${(hit.px / w) * 100}%`, top: `${Math.max(0, hit.py - 10)}px` }} role="status">
      <div className="tk-tip-row">
        <span className="tk-tip-name tk-ov-tip-name">{runLabel(hit.run)}</span>
      </div>
      <div className="tk-tip-row">
        <span className="tk-tip-val">{num(hit.value)}</span>
        <span className="muted">
          {metric}
          {hit.step !== null ? ` · step ${hit.step}` : ''}
          {hit.group !== null && by ? ` · ${by} ${hit.group}` : ''}
        </span>
      </div>
      <div className="muted small">Click to open · right-click for more</div>
    </div>
  )
}

function Lines({ metric, runs, data, colour, groupOf, picked, togglePick, isPicked }: PlotProps) {
  const { ref, w } = useWidth()
  const svg = useRef<SVGSVGElement>(null)
  const order = useMemo(() => [...runs].sort((a, b) => (lastOf(data.runs[b.id]?.series[metric]) ?? -Infinity) - (lastOf(data.runs[a.id]?.series[metric]) ?? -Infinity)), [runs, data, metric])
  const act = usePlotActions(order, isPicked, togglePick)
  const frame = useMemo(() => {
    let x0 = Infinity
    let x1 = -Infinity
    let y0 = Infinity
    let y1 = -Infinity
    for (const r of runs) {
      const s = data.runs[r.id]?.series[metric]
      if (!s) continue
      for (let i = 0; i < s.step.length; i++) {
        const v = s.value[i]
        if (!finite(v)) continue
        x0 = Math.min(x0, s.step[i])
        x1 = Math.max(x1, s.step[i])
        y0 = Math.min(y0, v)
        y1 = Math.max(y1, v)
      }
    }
    if (!Number.isFinite(x0)) return null
    if (y0 === y1) [y0, y1] = [y0 - Math.abs(y0 || 1) * 0.05, y1 + Math.abs(y1 || 1) * 0.05]
    if (x0 === x1) [x0, x1] = [x0 - 1, x1 + 1]
    const pad = (y1 - y0) * 0.04
    return { x0, x1, y0: y0 - pad, y1: y1 + pad }
  }, [runs, data, metric])
  const sx = (x: number) => (frame ? PAD.l + ((x - frame.x0) / (frame.x1 - frame.x0)) * (w - PAD.l - PAD.r) : 0)
  const sy = (y: number) => (frame ? PAD.t + (1 - (y - frame.y0) / (frame.y1 - frame.y0)) * (H - PAD.t - PAD.b) : 0)
  const points = useMemo(() => {
    const out: Point[] = []
    for (const r of runs) {
      const s = data.runs[r.id]?.series[metric]
      if (!s) continue
      for (let i = 0; i < s.step.length; i++) if (finite(s.value[i])) out.push({ id: r.id, x: sx(s.step[i]), y: sy(s.value[i] as number), step: s.step[i], value: s.value[i] as number })
    }
    return out
  }, [runs, data, metric, w, frame])
  const [cursor, setCursor] = useState<Point | null>(null)
  if (!frame) return <p className="tk-chart-empty muted">None of the shown runs logged a number for {metric}.</p>
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const b = svg.current?.getBoundingClientRect()
    if (!b) return
    const vx = ((e.clientX - b.left) / b.width) * w
    const vy = ((e.clientY - b.top) / b.height) * H
    let best: Point | null = null
    let d = 24 * 24
    for (const p of points) {
      const dd = (p.x - vx) ** 2 + (p.y - vy) ** 2
      if (dd < d) [best, d] = [p, dd]
    }
    setCursor(best)
    act.setHover(best?.id ?? null)
  }
  const hovered = act.hover
  const keyPoint = !cursor && hovered ? points.filter((p) => p.id === hovered).pop() ?? null : null
  const at = cursor && cursor.id === hovered ? cursor : keyPoint
  const hitRun = at ? runs.find((r) => r.id === at.id) : undefined
  const dim = (id: string) => (hovered ? id !== hovered : picked.length > 0 && !picked.includes(id))
  return (
    <div ref={ref} className="tk-chart-plot">
      <svg
        ref={svg}
        className="tk-chart-svg tk-ov-svg"
        viewBox={`0 0 ${w} ${H}`}
        role="img"
        tabIndex={0}
        aria-label={`${metric} by step for ${runs.length} runs; arrow keys step through the runs, Enter opens one`}
        onPointerMove={move}
        onPointerLeave={() => {
          setCursor(null)
          act.setHover(null)
        }}
        onClick={() => hovered && openTrackerRun(hovered)}
        onContextMenu={(e) => act.onMenu(e, hitRun)}
        onKeyDown={(e) => {
          setCursor(null)
          act.key(e)
        }}
        data-action="local"
      >
        {ticks(frame.y0, frame.y1).map((v) => (
          <g key={`y${v}`}>
            <line x1={PAD.l} x2={w - PAD.r} y1={sy(v)} y2={sy(v)} className="tk-grid" />
            <text x={PAD.l - 6} y={sy(v) + 3.5} textAnchor="end" className="tk-tick">
              {num(v)}
            </text>
          </g>
        ))}
        {ticks(frame.x0, frame.x1, 4).map((v) => (
          <text key={`x${v}`} x={sx(v)} y={H - 5} textAnchor="middle" className="tk-tick">
            {stepLabel(v)}
          </text>
        ))}
        <line x1={PAD.l} x2={PAD.l} y1={PAD.t} y2={H - PAD.b} className="tk-axis" />
        <line x1={PAD.l} x2={w - PAD.r} y1={H - PAD.b} y2={H - PAD.b} className="tk-axis" />
        {[...runs.filter((r) => dim(r.id)), ...runs.filter((r) => !dim(r.id))].map((r) => {
          const i = runs.indexOf(r)
          const pts = points.filter((p) => p.id === r.id)
          const c = colour(r, i)
          return (
            <g key={r.id} className={`tk-ov-line${dim(r.id) ? ' is-dim' : ''}`}>
              {pts.length > 1 && <polyline fill="none" stroke={c} strokeWidth={r.id === hovered ? 2.4 : 1.3} strokeLinejoin="round" points={pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')} />}
              {pts.length <= 20 && pts.map((p) => <circle key={`${p.step}`} cx={p.x} cy={p.y} r={pts.length === 1 ? 3 : 2} fill={c} />)}
            </g>
          )
        })}
        {at && <circle cx={at.x} cy={at.y} r={4} className="tk-ov-ring" />}
      </svg>
      {at && hitRun && <Tip hit={{ run: hitRun, step: at.step, value: at.value, px: at.x, py: at.y, group: groupOf(at.id) }} w={w} metric={metric} by={undefined} />}
      {act.menuEl}
    </div>
  )
}

function Dots({ metric, runs, data, colour, groupOf, by, picked, togglePick, isPicked }: PlotProps & { by: string }) {
  const { ref, w } = useWidth()
  const LABEL = by ? 96 : 8
  const ROW = 18
  const vals = useMemo(() => runs.map((r) => ({ r, v: lastOf(data.runs[r.id]?.series[metric]) })).filter((x): x is { r: TrackerRunRow; v: number } => x.v !== null), [runs, data, metric])
  const rowsOf = useMemo(() => {
    const m = new Map<string, { r: TrackerRunRow; v: number }[]>()
    for (const x of vals) {
      const g = groupOf(x.r.id) ?? 'all runs'
      m.set(g, [...(m.get(g) ?? []), x])
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
  }, [vals, by])
  const order = useMemo(() => rowsOf.flatMap(([, xs]) => [...xs].sort((a, b) => a.v - b.v).map((x) => x.r)), [rowsOf])
  const act = usePlotActions(order, isPicked, togglePick)
  const svg = useRef<SVGSVGElement>(null)
  if (!vals.length) return <p className="tk-chart-empty muted">None of the shown runs logged a number for {metric}.</p>
  let lo = Math.min(...vals.map((x) => x.v))
  let hi = Math.max(...vals.map((x) => x.v))
  if (lo === hi) [lo, hi] = [lo - Math.abs(lo || 1) * 0.05, hi + Math.abs(hi || 1) * 0.05]
  const pad = (hi - lo) * 0.04
  ;[lo, hi] = [lo - pad, hi + pad]
  const height = Math.max(76, PAD.t + rowsOf.length * ROW + PAD.b)
  const sx = (v: number) => LABEL + ((v - lo) / (hi - lo)) * (w - LABEL - PAD.r)
  const dots: { r: TrackerRunRow; v: number; x: number; y: number; g: string }[] = []
  rowsOf.forEach(([g, xs], gi) => {
    const mid = PAD.t + gi * ROW + ROW / 2
    let prev = -Infinity
    let flip = 0
    for (const x of [...xs].sort((a, b) => a.v - b.v)) {
      const px = sx(x.v)
      flip = px - prev < 7 ? flip + 1 : 0
      prev = px
      dots.push({ r: x.r, v: x.v, x: px, y: mid + (flip === 0 ? 0 : (flip % 2 ? -1 : 1) * Math.min(7, 3 + Math.floor((flip - 1) / 2) * 2)), g })
    }
  })
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const b = svg.current?.getBoundingClientRect()
    if (!b) return
    const vx = ((e.clientX - b.left) / b.width) * w
    const vy = ((e.clientY - b.top) / b.height) * height
    let best: string | null = null
    let d = 14 * 14
    for (const p of dots) {
      const dd = (p.x - vx) ** 2 + (p.y - vy) ** 2
      if (dd < d) [best, d] = [p.r.id, dd]
    }
    act.setHover(best)
  }
  const hovered = act.hover
  const at = hovered ? dots.find((p) => p.r.id === hovered) : undefined
  const dim = (id: string) => (hovered ? id !== hovered : picked.length > 0 && !picked.includes(id))
  return (
    <div ref={ref} className="tk-chart-plot">
      <svg
        ref={svg}
        className="tk-chart-svg tk-ov-svg"
        viewBox={`0 0 ${w} ${height}`}
        role="img"
        tabIndex={0}
        aria-label={`${metric}, one value per run${by ? `, grouped by ${by}` : ''}, ${vals.length} runs; arrow keys step through the runs, Enter opens one`}
        onPointerMove={move}
        onPointerLeave={() => act.setHover(null)}
        onClick={() => hovered && openTrackerRun(hovered)}
        onContextMenu={(e) => act.onMenu(e, at?.r)}
        onKeyDown={act.key}
        data-action="local"
      >
        {ticks(lo, hi, 4).map((v) => (
          <g key={`x${v}`}>
            <line x1={sx(v)} x2={sx(v)} y1={PAD.t} y2={height - PAD.b} className="tk-grid" />
            <text x={sx(v)} y={height - 5} textAnchor="middle" className="tk-tick">
              {num(v)}
            </text>
          </g>
        ))}
        {rowsOf.map(([g, xs], gi) => {
          const mid = PAD.t + gi * ROW + ROW / 2
          const mean = xs.reduce((s, x) => s + x.v, 0) / xs.length
          return (
            <g key={g}>
              {gi > 0 && <line x1={by ? 4 : LABEL} x2={w - PAD.r} y1={mid - ROW / 2} y2={mid - ROW / 2} className="tk-grid" />}
              {by && (
                <text x={4} y={mid + 3.5} className="tk-tick tk-ov-row">
                  <title>{`${by} = ${g}: ${xs.length} runs, mean ${num(mean)}`}</title>
                  {g.length > 13 ? `${g.slice(0, 12)}…` : g} ({xs.length})
                </text>
              )}
              <line x1={sx(mean)} x2={sx(mean)} y1={mid - 8} y2={mid + 8} className="tk-ov-mean" />
            </g>
          )
        })}
        {[...dots.filter((p) => dim(p.r.id)), ...dots.filter((p) => !dim(p.r.id))].map((p) => (
          <circle key={p.r.id} cx={p.x} cy={p.y} r={p.r.id === hovered ? 5 : 3.6} fill={colour(p.r, runs.indexOf(p.r))} className={`tk-ov-dot${dim(p.r.id) ? ' is-dim' : ''}`} />
        ))}
        {at && <circle cx={at.x} cy={at.y} r={6.5} className="tk-ov-ring" />}
      </svg>
      {at && <Tip hit={{ run: at.r, step: null, value: at.v, px: at.x, py: at.y, group: by ? at.g : null }} w={w} metric={metric} by={by} />}
      {act.menuEl}
    </div>
  )
}
