import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { everyVisible } from '@/data/visible'
import { journalMark } from '@/data/journal'
import { compileExpr, fmtNum, loadRows, parseBlock, pick, ticks, type Row } from '@/data/notes'

const W = 640
const H = 260
const PAD = { l: 48, r: 16, t: 12, b: 34 }

interface Series {
  label: string
  points: { x: number; y: number; label?: string; lo?: number; hi?: number }[]
}

function asNum(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v)
    if (Number.isFinite(n)) return n
    const t = Date.parse(v)
    return Number.isFinite(t) ? t : null
  }
  return null
}

const num = (v: unknown): number | undefined => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v))

const isTime =(rows: Row[], x: string) => rows.some((r) => typeof r[x] === 'string' && !Number.isFinite(Number(r[x])) && Number.isFinite(Date.parse(String(r[x]))))

export function Plot({ series: raw, kind, xLabel, yLabel, time, logY, xCats, yMin, yMax, marks = [], hlines = [], dashed = [] }: { series: Series[]; kind: 'line' | 'bar' | 'scatter'; xLabel?: string; yLabel?: string; time?: boolean; logY?: boolean; xCats?: string[]; yMin?: number; yMax?: number; marks?: number[]; hlines?: number[]; dashed?: string[] }) {
  const [hover, setHover] = useState<number | null>(null)
  const lo = Number.isFinite(yMin) ? yMin! : -Infinity
  const hi = Number.isFinite(yMax) ? yMax! : Infinity
  const series = raw.map((s) => ({ ...s, points: s.points.filter((p) => p.y >= lo && p.y <= hi) })).filter((s) => s.points.length)
  const all = series.flatMap((s) => s.points)
  if (!all.length) return <p className="nb-error">No values fall inside the y range {fmtNum(lo)} to {fmtNum(hi)}.</p>
  const xs = all.map((p) => p.x)
  const ysRaw = all.flatMap((p) => [p.y, ...(p.lo !== undefined ? [p.lo] : []), ...(p.hi !== undefined ? [p.hi] : [])]).filter((y) => y >= lo && y <= hi)
  const tf = (y: number) => (logY ? Math.log10(Math.max(y, 1e-12)) : y)
  let [x0, x1] = [Math.min(...xs), Math.max(...xs)]
  let [y0, y1] = [Number.isFinite(yMin) ? tf(yMin!) : Math.min(...ysRaw.map(tf)), Number.isFinite(yMax) ? tf(yMax!) : Math.max(...ysRaw.map(tf))]
  if (kind === 'bar' && !logY) y0 = Math.min(0, y0)
  if (x0 === x1) [x0, x1] = [x0 - 1, x1 + 1]
  if (y0 === y1) [y0, y1] = [y0 - 1, y1 + 1]
  const ypad = (y1 - y0) * 0.06
  if (!(kind === 'bar' && y0 === 0)) y0 -= ypad
  y1 += ypad
  const bar = kind === 'bar'
  const slots = bar ? (xCats?.length ?? new Set(xs).size) : 0
  const sx = (x: number) => (bar ? PAD.l + ((x + 0.5) / slots) * (W - PAD.l - PAD.r) : PAD.l + ((x - x0) / (x1 - x0)) * (W - PAD.l - PAD.r))
  const sy = (y: number) => PAD.t + (1 - (tf(y) - y0) / (y1 - y0)) * (H - PAD.t - PAD.b)
  const yt = ticks(y0, y1, 4)
  const xt = bar ? [] : ticks(x0, x1, 5)
  const xFmt = (x: number) => (time ? new Date(x).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : fmtNum(x))
  const hx = hover === null ? null : bar ? hover : xs.reduce((best, x) => (Math.abs(x - hover) < Math.abs(best - hover) ? x : best), xs[0])
  const bw = bar ? ((W - PAD.l - PAD.r) / slots / Math.max(1, series.length)) * 0.72 : 0
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - r.left) / r.width) * W
    if (bar) setHover(Math.max(0, Math.min(slots - 1, Math.floor(((px - PAD.l) / (W - PAD.l - PAD.r)) * slots))))
    else setHover(x0 + ((px - PAD.l) / (W - PAD.l - PAD.r)) * (x1 - x0))
  }
  const errBar = (cx: number, p: Series['points'][number], cap: number) => {
    if (p.lo === undefined || p.hi === undefined) return null
    const [a, b] = [sy(p.lo), sy(p.hi)]
    return <path d={`M${cx},${a}V${b}M${cx - cap},${a}H${cx + cap}M${cx - cap},${b}H${cx + cap}`} className="nb-err" />
  }
  const tip = hx === null ? [] : series.map((s, i) => ({ s, i, p: s.points.find((p) => p.x === hx) })).filter((t) => t.p)
  return (
    <div className="nb-plot">
      {series.length > 1 && (
        <div className="nb-legend">
          {series.map((s, i) => (
            <span key={s.label} className="nb-legend-item">
              <i className={`nb-swatch nb-s${(i % 8) + 1}`} />
              {s.label}
            </span>
          ))}
        </div>
      )}
      <svg viewBox={`0 0 ${W} ${H}`} className="nb-svg" role="img" aria-label={`${kind} chart${yLabel ? ` of ${yLabel}` : ''}`} onPointerMove={move} onPointerLeave={() => setHover(null)}>
        {yt.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={sy(logY ? Math.pow(10, v) : v)} y2={sy(logY ? Math.pow(10, v) : v)} className="nb-grid" />
            <text x={PAD.l - 6} y={sy(logY ? Math.pow(10, v) : v)} className="nb-tick" textAnchor="end" dominantBaseline="middle">
              {fmtNum(logY ? Math.pow(10, v) : v)}
            </text>
          </g>
        ))}
        {xt.map((v) => (
          <text key={v} x={sx(v)} y={H - PAD.b + 16} className="nb-tick" textAnchor="middle">
            {xFmt(v)}
          </text>
        ))}
        {bar &&
          (xCats ?? []).map((c, i) =>
            slots <= (W - PAD.l - PAD.r) / 70 ? (
              <text key={c + i} x={sx(i)} y={H - PAD.b + 16} className="nb-tick" textAnchor="middle">
                {c.length > 12 ? `${c.slice(0, 11)}…` : c}
              </text>
            ) : null
          )}
        {xLabel && (
          <text x={(PAD.l + W - PAD.r) / 2} y={H - 4} className="nb-axis" textAnchor="middle">
            {xLabel}
          </text>
        )}
        {hlines.filter((v) => tf(v) >= y0 && tf(v) <= y1).map((v) => <line key={`h${v}`} x1={PAD.l} x2={W - PAD.r} y1={sy(v)} y2={sy(v)} className="nb-ref" />)}
        {bar ? null : marks.filter((v) => v >= x0 && v <= x1).map((v) => <line key={`m${v}`} x1={sx(v)} x2={sx(v)} y1={PAD.t} y2={H - PAD.b} className="nb-vmark" />)}
        <g className="nb-marks">
          {series.map((s, i) => {
            const cls = `nb-s${(i % 8) + 1}`
            if (kind === 'line') {
              const pts = [...s.points].sort((a, b) => a.x - b.x)
              const d = pts.map((p, j) => `${j ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('')
              const bp = pts.filter((p) => p.lo !== undefined && p.hi !== undefined)
              const band = bp.length > 1 ? `${bp.map((p, j) => `${j ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.hi!).toFixed(1)}`).join('')}${[...bp].reverse().map((p) => `L${sx(p.x).toFixed(1)},${sy(p.lo!).toFixed(1)}`).join('')}Z` : null
              return (
                <g key={s.label}>
                  {band && <path d={band} className={`nb-band ${cls}`} />}
                  <path d={d} className={`nb-line ${cls}${dashed.includes(s.label) ? ' is-dashed' : ''}`} />
                  {pts.length <= 40 && pts.map((p, j) => <circle key={j} cx={sx(p.x)} cy={sy(p.y)} r={2.5} className={`nb-dot ${cls}`} />)}
                </g>
              )
            }
            if (kind === 'scatter') return <g key={s.label}>{s.points.map((p, j) => <g key={j}>{errBar(sx(p.x), p, 4)}<circle cx={sx(p.x)} cy={sy(p.y)} r={4} className={`nb-dot ${cls}`} /></g>)}</g>
            return (
              <g key={s.label}>
                {s.points.map((p, j) => {
                  const base = sy(logY ? Math.pow(10, y0) : Math.max(y0, 0))
                  const top = sy(p.y)
                  const x = sx(p.x) - (bw * series.length) / 2 + i * bw
                  return <g key={j}><rect x={x + 1} width={Math.max(1, bw - 2)} y={Math.min(top, base)} height={Math.abs(base - top)} rx={3} className={`nb-bar ${cls}`} />{errBar(x + bw / 2, p, Math.min(6, bw / 4))}</g>
                })}
              </g>
            )
          })}
        </g>
        {hx !== null && tip.length > 0 && <line x1={sx(hx)} x2={sx(hx)} y1={PAD.t} y2={H - PAD.b} className="nb-cross" />}
      </svg>
      {hx !== null && tip.length > 0 && (
        <div className="nb-tip" style={{ left: `${(sx(hx) / W) * 100}%` }}>
          <b>{bar ? (xCats?.[hx] ?? hx) : xFmt(hx)}</b>
          {tip.map((t) => (
            <span key={t.s.label}>
              {series.length > 1 && <i className={`nb-swatch nb-s${(t.i % 8) + 1}`} />}
              {series.length > 1 ? `${t.s.label}: ` : ''}
              {fmtNum(t.p!.y)}
              {t.p!.lo !== undefined && t.p!.hi !== undefined ? ` [${fmtNum(t.p!.lo)}, ${fmtNum(t.p!.hi)}]` : ''}
              {t.p!.label ? ` · ${t.p!.label}` : ''}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function Frame({ title, caption, children, error }: { title?: string; caption?: string; children?: ReactNode; error?: string | null }) {
  return (
    <figure className="nb-frame">
      {title && <figcaption className="nb-title">{title}</figcaption>}
      {error ? <p className="nb-error">{error}</p> : children}
      {caption && <p className="nb-caption">{caption}</p>}
    </figure>
  )
}

export function ChartBlock({ source }: { source: string }) {
  const { props } = useMemo(() => parseBlock(source), [source])
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [table, setTable] = useState(false)
  const key = JSON.stringify(props)
  const mountedAt = useRef(performance.now())
  const shown = useRef(false)
  useEffect(() => {
    if (!rows || shown.current) return
    shown.current = true
    requestAnimationFrame(() => journalMark({ t: Date.now(), k: 'g', a: 'chart-shown', s: location.hash.slice(2), m: String(props.data ?? props.call ?? 'inline'), d: Math.round(performance.now() - mountedAt.current) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows])
  useEffect(() => {
    let live = true
    setError(null)
    loadRows(props).then(
      (r) => live && setRows(r),
      (e: Error) => live && setError(`Can’t load this chart’s data: ${e.message}`)
    )
    const every = Number(props.refresh)
    const stopRefresh = props.call && every > 0 ? everyVisible(() => void loadRows(props).then((r) => live && setRows(r)).catch(() => undefined), Math.max(5, every) * 1000) : undefined
    return () => {
      live = false
      stopRefresh?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const x = String(props.x ?? '')
  const ys = (Array.isArray(props.y) ? props.y : [props.y]).filter(Boolean).map(String)
  const kind = props.kind === 'bar' || props.kind === 'scatter' ? props.kind : 'line'
  const heat = props.kind === 'heatmap'
  const nums = (k: unknown) => (Array.isArray(k) ? k : k === undefined || k === null || k === '' ? [] : [k]).map(Number).filter(Number.isFinite)
  const strs = (k: unknown) => (Array.isArray(k) ? k.map(String) : typeof k === 'string' && k ? [k] : [])
  const built = useMemo(() => {
    if (!rows) return null
    if (heat) return null
    if (!x || !ys.length) return { error: 'A chart needs x: <column> and y: <column or [columns]>' }
    const time = isTime(rows, x)
    const cats = kind === 'bar' ? [...new Set(rows.map((r) => String(pick(r, x))))] : undefined
    const xv = (r: Row) => (cats ? cats.indexOf(String(pick(r, x))) : asNum(pick(r, x)))
    const cols = (k: unknown) => (Array.isArray(k) ? k.map(String) : typeof k === 'string' && k ? [k] : [])
    const lows = cols(props.low)
    const highs = cols(props.high)
    const bounds = (r: Row, i: number) => {
      const l = lows.length === 1 ? lows[0] : lows[i]
      const h = highs.length === 1 ? highs[0] : highs[i]
      const a = l ? asNum(pick(r, l)) : null
      const b = h ? asNum(pick(r, h)) : null
      return a !== null && b !== null ? { lo: Math.min(a, b), hi: Math.max(a, b) } : {}
    }
    const by = typeof props.series === 'string' ? props.series : null
    let series: Series[]
    if (by) {
      const groups = new Map<string, Row[]>()
      for (const r of rows) {
        const g = String(pick(r, by) ?? '—')
        groups.set(g, [...(groups.get(g) ?? []), r])
      }
      series = [...groups].slice(0, 8).map(([label, rs]) => ({ label, points: rs.flatMap((r) => { const a = xv(r); const b = asNum(pick(r, ys[0])); return a !== null && b !== null ? [{ x: a, y: b, ...bounds(r, 0) }] : [] }) }))
    } else series = ys.slice(0, 8).map((y, yi) => ({ label: y, points: rows.flatMap((r) => { const a = xv(r); const b = asNum(pick(r, y)); const l = typeof props.label === 'string' ? String(pick(r, props.label) ?? '') : undefined; return a !== null && b !== null ? [{ x: a, y: b, label: l, ...bounds(r, yi) }] : [] }) }))
    series = series.filter((s) => s.points.length)
    if (!series.length) return { error: `No numeric values in ${ys.join(', ')} against ${x}` }
    return { series, time, cats }
  }, [rows, x, ys.join('\n'), kind, props.series, props.label, JSON.stringify([props.low, props.high])])
  if (heat) {
    const z = String(props.z ?? '')
    const herr = rows && (!x || !ys[0] || !z) ? 'A heatmap needs x: <column>, y: <column> and z: <value column>' : null
    return (
      <Frame title={typeof props.title === 'string' ? props.title : undefined} caption={typeof props.caption === 'string' ? props.caption : undefined} error={error ?? herr}>
        {!rows ? (
          <p className="nb-loading is-chart" style={{ aspectRatio: `${W} / ${H}` }} aria-busy="true">Loading data…</p>
        ) : (
          <>
            {table ? <RowsTable rows={rows} /> : <Heatmap rows={rows} x={x} y={ys[0]} z={z} zMin={num(props.zMin)} zMax={num(props.zMax)} xLabel={typeof props.xLabel === 'string' ? props.xLabel : undefined} />}
            <div className="nb-foot">
              <span className="muted">{String(props.data ?? (props.call ? `live: ${props.call}` : 'inline'))} · {rows.length} rows</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTable((t) => !t)}>{table ? 'Show chart' : 'Show table'}</button>
            </div>
          </>
        )}
      </Frame>
    )
  }
  return (
    <Frame title={typeof props.title === 'string' ? props.title : undefined} caption={typeof props.caption === 'string' ? props.caption : undefined} error={error ?? (built && 'error' in built ? (built.error ?? null) : null)}>
      {!built ? (
        <p className="nb-loading is-chart" style={{ aspectRatio: `${W} / ${H}` }} aria-busy="true">Loading data…</p>
      ) : 'series' in built && built.series ? (
        <>
          {table ? <RowsTable rows={rows!} /> : <Plot series={built.series} kind={kind} xLabel={typeof props.xLabel === 'string' ? props.xLabel : x} yLabel={typeof props.yLabel === 'string' ? props.yLabel : ys.join(', ')} time={built.time} logY={props.logY === true} xCats={built.cats} yMin={num(props.yMin)} yMax={num(props.yMax)} marks={nums(props.marks)} hlines={nums(props.hline)} dashed={strs(props.dashed)} />}
          <div className="nb-foot">
            <span className="muted">{String(props.data ?? (props.call ? `live: ${props.call}` : 'inline'))} · {rows!.length} rows</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTable((t) => !t)}>{table ? 'Show chart' : 'Show table'}</button>
          </div>
        </>
      ) : null}
    </Frame>
  )
}

function Heatmap({ rows, x, y, z, zMin, zMax, xLabel }: { rows: Row[]; x: string; y: string; z: string; zMin?: number; zMax?: number; xLabel?: string }) {
  const [hover, setHover] = useState<string | null>(null)
  const xc = [...new Set(rows.map((r) => String(pick(r, x))))]
  const yc = [...new Set(rows.map((r) => String(pick(r, y))))]
  const cell = new Map(rows.map((r) => [`${pick(r, y)}\u0000${pick(r, x)}`, asNum(pick(r, z))]))
  const vals = [...cell.values()].filter((v): v is number => v !== null)
  if (!vals.length) return <p className="nb-error">No numeric values in {z}.</p>
  const m = Math.max(Math.abs(zMin ?? Math.min(...vals)), Math.abs(zMax ?? Math.max(...vals))) || 1
  const L = 130
  const cw = (W - L - 8) / xc.length
  const ch = 22
  const top = 6
  const Hh = top + ch * yc.length + 70
  const fill = (v: number) => `color-mix(in srgb, ${v >= 0 ? 'var(--nb-pos)' : 'var(--nb-neg)'} ${Math.round(Math.min(1, Math.abs(v) / m) * 100)}%, var(--surface))`
  return (
    <div className="nb-plot">
      <svg viewBox={`0 0 ${W} ${Hh}`} className="nb-svg" role="img" aria-label={`heatmap of ${z} by ${y} and ${x}`} onPointerLeave={() => setHover(null)}>
        {yc.map((yy, i) => (
          <g key={yy}>
            <text x={L - 6} y={top + i * ch + ch / 2} className="nb-tick" textAnchor="end" dominantBaseline="middle">{yy}</text>
            {xc.map((xx, j) => {
              const v = cell.get(`${yy}\u0000${xx}`) ?? null
              const k = `${yy}\u0000${xx}`
              return (
                <g key={xx} onPointerEnter={() => setHover(k)}>
                  <rect x={L + j * cw} y={top + i * ch} width={cw - 1} height={ch - 1} className={`nb-cell${hover === k ? ' is-hover' : ''}`} style={{ fill: v === null ? 'var(--surface-2, var(--surface))' : fill(v) }}>
                    <title>{`${yy} · ${xx}: ${v === null ? '—' : fmtNum(v)}`}</title>
                  </rect>
                  {v !== null && cw > 34 && <text x={L + j * cw + cw / 2} y={top + i * ch + ch / 2} className="nb-cell-text" textAnchor="middle" dominantBaseline="middle">{v >= 0 ? '+' : ''}{v.toFixed(2)}</text>}
                </g>
              )
            })}
          </g>
        ))}
        {xc.map((xx, j) => (
          <text key={xx} transform={`translate(${L + j * cw + cw / 2},${top + ch * yc.length + 8}) rotate(30)`} className="nb-tick" textAnchor="start" dominantBaseline="hanging">{xx}</text>
        ))}
        {xLabel && <text x={(L + W) / 2} y={Hh - 4} className="nb-axis" textAnchor="middle">{xLabel}</text>}
      </svg>
    </div>
  )
}

function RowsTable({ rows }: { rows: Row[] }) {
  const cols = [...new Set(rows.slice(0, 50).flatMap((r) => Object.keys(r)))].slice(0, 12)
  return (
    <div className="nb-table" tabIndex={0} aria-label="Chart data">
      <table>
        <thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>
          {rows.slice(0, 500).map((r, i) => (
            <tr key={i}>{cols.map((c) => <td key={c}>{typeof r[c] === 'number' ? fmtNum(r[c] as number) : String(r[c] ?? '')}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

interface Param {
  name: string
  min: number
  max: number
  step: number
  value: number
  label: string
}

export function PlotBlock({ source }: { source: string }) {
  const { props } = useMemo(() => parseBlock(source), [source])
  const params = useMemo<Param[]>(() => {
    const raw = (props.params && typeof props.params === 'object' ? props.params : {}) as Record<string, unknown>
    return Object.entries(raw).map(([name, v]) => {
      const a: Record<string, unknown> = Array.isArray(v) ? { min: v[0], max: v[1], value: v[2] ?? v[0], step: v[3] } : ((v ?? {}) as Record<string, unknown>)
      const min = Number(a.min ?? 0)
      const max = Number(a.max ?? 1)
      return { name, min, max, value: Number(a.value ?? min), step: Number(a.step) || (max - min) / 100, label: String(a.label ?? name) }
    })
  }, [props.params])
  const [vals, setVals] = useState<Record<string, number>>(() => Object.fromEntries(params.map((p) => [p.name, p.value])))
  const curves = useMemo(() => {
    const list = Array.isArray(props.curves) ? (props.curves as { label?: string; y?: string }[]) : props.y ? [{ label: String(props.yLabel ?? 'y'), y: String(props.y) }] : []
    try {
      return { list: list.map((c, i) => ({ label: c.label ?? `curve ${i + 1}`, f: compileExpr(String(c.y ?? '')) })), error: null }
    } catch (e) {
      return { list: [], error: `Can’t read the plot’s expression: ${(e as Error).message}` }
    }
  }, [props.curves, props.y, props.yLabel])
  const show = useMemo(() => {
    try {
      return typeof props.show === 'string' ? compileExpr(props.show) : null
    } catch {
      return null
    }
  }, [props.show])
  const [lo, hi] = Array.isArray(props.x) ? props.x.map(Number) : [0, 1]
  const n = 160
  let error = curves.error
  const series: Series[] = []
  if (!error) {
    try {
      for (const c of curves.list) {
        const points: Series['points'] = []
        for (let i = 0; i <= n; i++) {
          const x = lo + ((hi - lo) * i) / n
          const y = c.f({ ...vals, x })
          if (Number.isFinite(y)) points.push({ x, y })
        }
        series.push({ label: c.label, points })
      }
    } catch (e) {
      error = (e as Error).message
    }
  }
  let readout: string | null = null
  try {
    readout = show ? fmtNum(show({ ...vals })) : null
  } catch {
    readout = null
  }
  return (
    <Frame title={typeof props.title === 'string' ? props.title : undefined} caption={typeof props.caption === 'string' ? props.caption : undefined} error={error}>
      <div className="nb-sliders">
        {params.map((p) => (
          <label key={p.name} className="nb-slider">
            <span>{p.label}</span>
            <input type="range" min={p.min} max={p.max} step={p.step} value={vals[p.name] ?? p.value} onChange={(e) => setVals((v) => ({ ...v, [p.name]: Number(e.target.value) }))} onDoubleClick={() => setVals((v) => ({ ...v, [p.name]: p.value }))} title="Double-click to reset" />
            <output>{fmtNum(vals[p.name] ?? p.value)}</output>
          </label>
        ))}
        {readout !== null && (
          <p className="nb-readout">
            {String(props.showLabel ?? 'Value')}: <b>{readout}</b>
          </p>
        )}
      </div>
      {series.some((s) => s.points.length) ? <Plot series={series} kind="line" xLabel={String(props.xLabel ?? 'x')} yLabel={String(props.yLabel ?? 'y')} logY={props.logY === true} yMin={num(props.yMin)} yMax={num(props.yMax)} /> : !error && <p className="nb-error">The curve has no finite values on this range.</p>}
    </Frame>
  )
}

export function StepsBlock({ source, render }: { source: string; render: (md: string) => ReactNode }) {
  const { props, body } = useMemo(() => parseBlock(source), [source])
  const steps = useMemo(() => body.split(/\n-{3,}\s*\n/).map((s) => s.trim()).filter(Boolean), [body])
  const [i, setI] = useState(0)
  const at = Math.min(i, steps.length - 1)
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') setI((v) => Math.min(steps.length - 1, v + 1))
    else if (e.key === 'ArrowLeft') setI((v) => Math.max(0, v - 1))
    else if (e.key === 'Home') setI(0)
    else if (e.key === 'End') setI(steps.length - 1)
    else return
    e.preventDefault()
  }
  if (!steps.length) return <Frame error="This steps block has no steps: separate them with lines of ---" />
  return (
    <Frame title={typeof props.title === 'string' ? props.title : undefined}>
      <div className="nb-steps" tabIndex={0} onKeyDown={key} aria-roledescription="step-through" aria-label={`Step ${at + 1} of ${steps.length}`}>
        <div key={at} className="nb-step">{render(steps[at])}</div>
        <div className="nb-step-nav">
          <button type="button" className="btn btn-ghost btn-sm" disabled={at === 0} title={at === 0 ? 'This is the first step' : 'Previous step (←)'} onClick={() => setI(at - 1)}>Back</button>
          <span className="nb-step-dots" role="tablist" aria-label="Steps">
            {steps.map((_, j) => (
              <button key={j} type="button" role="tab" aria-selected={j === at} aria-label={`Step ${j + 1}`} className={`nb-step-dot${j === at ? ' is-on' : ''}`} onClick={() => setI(j)} />
            ))}
          </span>
          <button type="button" className="btn btn-ghost btn-sm" disabled={at === steps.length - 1} title={at === steps.length - 1 ? 'This is the last step' : 'Next step (→)'} onClick={() => setI(at + 1)}>Next</button>
        </div>
      </div>
    </Frame>
  )
}

export function HtmlBlock({ source }: { source: string }) {
  const { props, body } = useMemo(() => parseBlock(source), [source])
  const html = body || source
  const height = Math.max(80, Math.min(1600, Number(props.height) || 360))
  const ref = useRef<HTMLIFrameElement>(null)
  const sent = useRef(false)
  const send = () => {
    if (sent.current) return
    sent.current = true
    ref.current?.contentWindow?.postMessage({ type: 'notes-frame', html, dark: document.documentElement.dataset.theme === 'dark' }, '*')
  }
  useEffect(() => {
    sent.current = false
  }, [html])
  return (
    <Frame title={typeof props.title === 'string' ? props.title : undefined} caption={typeof props.caption === 'string' ? props.caption : undefined}>
      <iframe key={html} ref={ref} className="nb-html" sandbox="allow-scripts" src="notes-frame.html" onLoad={send} style={{ height }} title={typeof props.title === 'string' ? props.title : 'Interactive figure'} />
    </Frame>
  )
}

export function MoreBlock({ source, render }: { source: string; render: (md: string) => ReactNode }) {
  const { props, body } = useMemo(() => parseBlock(source), [source])
  const [open, setOpen] = useState(false)
  return (
    <div className={`nb-more${open ? ' is-open' : ''}`}>
      <button type="button" className="nb-more-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="nb-chev" aria-hidden>›</span>
        {String(props.title ?? 'More')}
      </button>
      {open && <div className="nb-more-body">{render(body)}</div>}
    </div>
  )
}
