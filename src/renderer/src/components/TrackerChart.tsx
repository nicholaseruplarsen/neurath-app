import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { num } from '@/data/platform'

export interface ChartSeries {
  id: string
  label: string
  color: string
  step: number[]
  value: (number | null)[]
}

const H0 = 170
const PAD0 = { l: 56, r: 12, t: 10, b: 24 }
const PAD_COMPACT = { l: 44, r: 8, t: 6, b: 18 }

function ticks(lo: number, hi: number, n = 4): number[] {
  if (!(hi > lo)) return [lo]
  const raw = (hi - lo) / n
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw
  const out: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)))
  return out
}

function nearest(steps: number[], x: number): number {
  let lo = 0
  let hi = steps.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (steps[mid] < x) lo = mid + 1
    else hi = mid
  }
  if (lo > 0 && Math.abs(steps[lo - 1] - x) <= Math.abs(steps[lo] - x)) return lo - 1
  return lo
}

const DOTS_UP_TO = 40

function pixelLine(s: ChartSeries, f: { x0: number; x1: number; y0: number; y1: number }, W: number, H: number, P: { l: number; r: number; t: number; b: number }): { points: string; dots: string[] } {
  const kx = (W - P.l - P.r) / (f.x1 - f.x0 || 1)
  const ky = (H - P.t - P.b) / (f.y1 - f.y0 || 1)
  const pts: string[] = []
  let n = 0
  let col = NaN
  let first = -1
  let lo = -1
  let hi = -1
  let last = -1
  const flush = () => {
    if (first < 0) return
    const keep = [...new Set([first, lo, hi, last])].sort((a, b) => a - b)
    for (const i of keep) pts.push(`${(P.l + (s.step[i] - f.x0) * kx).toFixed(1)},${(P.t + (f.y1 - (s.value[i] as number)) * ky).toFixed(1)}`)
  }
  for (let i = 0; i < s.step.length; i++) {
    const v = s.value[i]
    if (v === null || !Number.isFinite(v)) continue
    n++
    const c = Math.floor((s.step[i] - f.x0) * kx)
    if (c !== col) {
      flush()
      col = c
      first = lo = hi = last = i
      continue
    }
    if (v < (s.value[lo] as number)) lo = i
    if (v > (s.value[hi] as number)) hi = i
    last = i
  }
  flush()
  return { points: pts.join(' '), dots: n <= DOTS_UP_TO ? pts : [] }
}

const drawn = new WeakMap<(number | null)[], { key: string; step: number[]; out: { points: string; dots: string[] } }>()

function cachedLine(s: ChartSeries, f: { x0: number; x1: number; y0: number; y1: number }, W: number, H: number, P: { l: number; r: number; t: number; b: number }) {
  const key = `${W},${H},${f.x0},${f.x1},${f.y0},${f.y1},${P.l},${P.t}`
  const had = drawn.get(s.value)
  if (had && had.key === key && had.step === s.step) return had.out
  const out = pixelLine(s, f, W, H, P)
  drawn.set(s.value, { key, step: s.step, out })
  return out
}

export function TrackerChart({ metric, series, empty, height, compact = false, marker = null, xFormat, xName = 'step' }: { metric: string; series: ChartSeries[]; empty?: string; height?: number; compact?: boolean; marker?: number | null; xFormat?: (v: number) => string; xName?: string }) {
  const H = height ?? H0
  const PAD = compact ? PAD_COMPACT : PAD0
  const nTicks = compact ? 3 : 4
  const ref = useRef<SVGSVGElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(480)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => el.clientWidth > 0 && setW(Math.round(el.clientWidth))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const [hover, setHover] = useState<{ x: number; step: number } | null>(null)
  const frame = useMemo(() => {
    let x0 = Infinity
    let x1 = -Infinity
    let y0 = Infinity
    let y1 = -Infinity
    for (const s of series)
      for (let i = 0; i < s.step.length; i++) {
        const v = s.value[i]
        if (v === null || !Number.isFinite(v)) continue
        x0 = Math.min(x0, s.step[i])
        x1 = Math.max(x1, s.step[i])
        y0 = Math.min(y0, v)
        y1 = Math.max(y1, v)
      }
    if (!Number.isFinite(x0)) return null
    if (y0 === y1) [y0, y1] = [y0 - Math.abs(y0 || 1) * 0.05, y1 + Math.abs(y1 || 1) * 0.05]
    const pad = (y1 - y0) * 0.04
    return { x0, x1, y0: y0 - pad, y1: y1 + pad }
  }, [series])
  const lines = useMemo(() => (frame ? series.map((s) => ({ s, ...cachedLine(s, frame, W, H, PAD) })) : []), [series, frame, W, H, PAD])
  if (!frame)
    return (
      <div ref={box} className="tk-chart-plot">
        <p className="tk-chart-empty muted">{empty ?? `No points for ${metric} yet.`}</p>
      </div>
    )
  const { x0, x1, y0, y1 } = frame
  const sx = (x: number) => PAD.l + ((x - x0) / (x1 - x0 || 1)) * (W - PAD.l - PAD.r)
  const sy = (y: number) => PAD.t + (1 - (y - y0) / (y1 - y0 || 1)) * (H - PAD.t - PAD.b)
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const box = ref.current?.getBoundingClientRect()
    if (!box) return
    const vx = ((e.clientX - box.left) / box.width) * W
    if (vx < PAD.l || vx > W - PAD.r) return setHover(null)
    const step = x0 + ((vx - PAD.l) / (W - PAD.l - PAD.r)) * (x1 - x0)
    setHover({ x: vx, step })
  }
  const at = hover
    ? series
        .map((s) => {
          if (!s.step.length) return null
          const i = nearest(s.step, hover.step)
          return { s, step: s.step[i], value: s.value[i] }
        })
        .filter((x): x is { s: ChartSeries; step: number; value: number | null } => !!x)
    : []
  const single = series.length === 1
  return (
    <div ref={box} className="tk-chart-plot">
      <svg ref={ref} className="tk-chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${metric} by ${xName} for ${series.map((s) => s.label).join(', ')}`} onPointerMove={move} onPointerLeave={() => setHover(null)}>
        {ticks(y0, y1, nTicks).map((v) => (
          <g key={`y${v}`}>
            <line x1={PAD.l} x2={W - PAD.r} y1={sy(v)} y2={sy(v)} className="tk-grid" />
            <text x={PAD.l - 6} y={sy(v) + 3.5} textAnchor="end" className="tk-tick">{num(v)}</text>
          </g>
        ))}
        {marker !== null && marker >= x0 && marker < x1 && <line x1={sx(marker)} x2={sx(marker)} y1={PAD.t} y2={H - PAD.b} className="tk-marker" />}
        {ticks(x0, x1, nTicks).map((v) => (
          <text key={`x${v}`} x={sx(v)} y={H - 7} textAnchor="middle" className="tk-tick">{xFormat ? xFormat(v) : num(v)}</text>
        ))}
        <line x1={PAD.l} x2={PAD.l} y1={PAD.t} y2={H - PAD.b} className="tk-axis" />
        <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} className="tk-axis" />
        {lines.map(({ s, points, dots }) => (
          <g key={s.id}>
            <polyline fill="none" stroke={s.color} strokeWidth={1.5} strokeLinejoin="round" points={points} />
            {dots.map((p) => { const [cx, cy] = p.split(','); return <circle key={p} cx={cx} cy={cy} r={2.2} fill={s.color} /> })}
          </g>
        ))}
        {hover && (
          <g>
            <line x1={hover.x} x2={hover.x} y1={PAD.t} y2={H - PAD.b} className="tk-cross" />
            {at.map((a) => (a.value !== null && Number.isFinite(a.value) ? <circle key={a.s.id} cx={sx(a.step)} cy={sy(a.value)} r={3} fill={a.s.color} /> : null))}
          </g>
        )}
      </svg>
      {hover && at.length > 0 && (
        <div className={`tk-tip${hover.x > W * 0.6 ? ' is-left' : ''}`} style={{ left: `${(hover.x / W) * 100}%` }} role="status">
          {at.map((a) => (
            <div key={a.s.id} className="tk-tip-row">
              <span className="tk-swatch" style={{ background: a.s.color }} />
              {!single && <span className="tk-tip-name">{a.s.label}</span>}
              <span className="tk-tip-val">{a.value === null ? 'NaN' : num(a.value)}</span>
              <span className="muted">{xFormat ? xFormat(a.step) : `step ${a.step}`}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
