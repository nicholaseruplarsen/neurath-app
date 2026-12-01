import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { WslChartGrid, type GridItem } from '@/components/WslChartGrid'
import { WslDuplex } from '@/components/WslDuplex'
import { bytes, rate, useWslHistory, type WslLive } from '@/data/wsl'
import { WSL_KERNEL_IRQ, WSL_UNSPLIT, type WslHistory, type WslMetric, type WslPoint, type WslSample } from '../../../shared/wsl-monitor'

const W = 600
const H = 40
const UNSPLIT_WHY: Record<string, string> = {
  [WSL_KERNEL_IRQ]: 'Interrupt and softirq time (network and disk handling), which Linux charges to no process',
  ...Object.fromEntries(Object.values(WSL_UNSPLIT).map((u) => [u.label, u.why]))
}
const FIXED_GROUP_COLORS: Record<string, string> = {
  Chats: 'var(--wc-0)',
  'Neurath backend': 'var(--wc-1)',
  sshd: 'var(--wc-2)',
  Other: 'var(--wc-9)',
  ...Object.fromEntries(Object.keys(UNSPLIT_WHY).map((g) => [g, 'var(--wc-other)']))
}
const NET_NOTE = 'Split by process from ss every 10 s (TCP; other users’ sockets and UDP count as Not split).'
const PALETTE = ['var(--wc-3)', 'var(--wc-4)', 'var(--wc-5)', 'var(--wc-6)', 'var(--wc-7)', 'var(--wc-8)']

function colorOf(g: string): string {
  if (FIXED_GROUP_COLORS[g]) return FIXED_GROUP_COLORS[g]
  let h = 0
  for (const c of g) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return PALETTE[h % PALETTE.length]
}

export function WslCharts({ live, range, cores, procs }: { live: WslLive; range: number; cores: ReactNode; procs: GridItem }) {
  const { history: h, error } = useWslHistory(range, live)
  const gpuNow = live.samples[live.samples.length - 1]?.gpus[0] ?? null
  const hasGpu = !!h?.points.some((p) => p.gpu !== null)
  const items: GridItem[] =
    h && h.points.length
      ? [
          { id: 'cpu', title: 'CPU', node: <StackChart title="CPU" h={h} metric="cpu" fmt={(v) => `${Math.round(v)}%`} max={Math.max(100, h.cores * 100)} axis={(v) => `${Math.round(v / 100)}`} temp={(p) => p.cpuTemp} badge={cores} /> },
          ...(hasGpu ? [{ id: 'gpu', title: 'GPU', node: <GpuChart h={h} card={gpuNow} /> }] : []),
          { id: 'io', title: 'Disk', node: <WslDuplex h={h} metric="io" title="Disk" labels={['Read', 'Write']} note="devbox’s disks, all of them" samples={live.samples}><GroupLegend pts={h.points} metric="io" fmt={rate} peaks /></WslDuplex> },
          { id: 'mem', title: 'Memory', node: <StackChart title="Memory" h={h} metric="mem" fmt={(v) => bytes(v)} max={h.ramTotal || undefined} axis={(v) => `${Math.round(v / 1024 ** 3)}`} /> },
          { id: 'net', title: 'Network', node: <WslDuplex h={h} metric="net" title="Network" labels={['Download', 'Upload']} note={NET_NOTE} samples={live.samples}><GroupLegend pts={h.points} metric="net" fmt={rate} peaks /></WslDuplex> },
          procs
        ]
      : [procs]
  return (
    <section className="wc" aria-label="devbox by process">
      {!h ? (
        <p className={`wm-empty small${error ? ' is-error' : ' muted'}`}>
          {error ? (/unknown backend method/.test(error) ? 'The backend your window runs doesn’t have the history yet; it arrives with its next restart.' : `Can’t read the history: ${error}`) : 'Reading the history…'}
        </p>
      ) : (
        !h.points.length && <p className="wm-empty small muted">No history yet: btop-graphs on devbox has only just started.</p>
      )}
      <WslChartGrid items={items} keys={{ order: 'wsl.layout', sizes: 'wsl.layoutSizes' }} className="is-split" plotH={60} />
    </section>
  )
}

function groupsBiggestFirstOtherLast(points: WslPoint[], metric: WslMetric) {
  const sum = new Map<string, { total: number; peak: number }>()
  for (const p of points)
    for (const [g, v] of Object.entries(p.groups[metric])) {
      const s = sum.get(g) ?? { total: 0, peak: 0 }
      s.total += v
      s.peak = Math.max(s.peak, v)
      sum.set(g, s)
    }
  const now = points[points.length - 1]?.groups[metric] ?? {}
  return [...sum.entries()]
    .map(([g, s]) => ({ g, mean: s.total / points.length, peak: s.peak, now: now[g] ?? 0 }))
    .sort((a, b) => (a.g === 'Other' ? 1 : b.g === 'Other' ? -1 : b.mean - a.mean))
}

function useOnScreen(): [(el: HTMLDivElement | null) => void, boolean] {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const [on, setOn] = useState(true)
  useEffect(() => {
    if (!el) return
    const io = new IntersectionObserver(([e]) => setOn(e.isIntersecting))
    io.observe(el)
    return () => io.disconnect()
  }, [el])
  return [setEl, on]
}

function stackPlot(pts: WslPoint[], metric: WslMetric, rangeSeconds: number, max: number | undefined, temp?: (p: WslPoint) => number | null) {
  const groups = groupsBiggestFirstOtherLast(pts, metric)
  const yMax = Math.max(max ?? 0, ...pts.map((p) => Math.max(p.totals[metric], Object.values(p.groups[metric]).reduce((a, b) => a + b, 0))), 1e-9)
  const t1 = pts[pts.length - 1].t
  const span = Math.max(1, t1 - pts[0].t, rangeSeconds * 1000)
  const x = (t: number) => W - ((t1 - t) / span) * W
  const y = (v: number) => H - (v / yMax) * (H - 2)
  const base = pts.map(() => 0)
  const areas = groups.map(({ g }) => {
    const lower = base.slice()
    const upper = pts.map((p, i) => (base[i] += p.groups[metric][g] ?? 0))
    const upperEdge = pts.map((p, i) => `${x(p.t).toFixed(1)},${y(upper[i]).toFixed(1)}`)
    const lowerEdge = pts.map((p, i) => `${x(p.t).toFixed(1)},${y(lower[i]).toFixed(1)}`).reverse()
    return { g, d: [...upperEdge, ...lowerEdge].join(' ') }
  })
  const temps = temp ? pts.flatMap((p) => (temp(p) === null ? [] : [`${x(p.t).toFixed(1)},${tempY(temp(p)!).toFixed(1)}`])) : []
  return { areas, temps, yMax, t1, span }
}

function StackChart({ title, h, metric, fmt, max, axis, temp, peaks, note, badge }: { badge?: ReactNode; title: string; h: WslHistory; metric: WslMetric; fmt: (v: number) => string; max?: number; axis: (v: number) => string; temp?: (p: WslPoint) => number | null; peaks?: boolean; note?: string }) {
  const pts = h.points
  const [box, onScreen] = useOnScreen()
  const kept = useRef<{ pts: WslPoint[]; plot: ReturnType<typeof stackPlot> } | null>(null)
  if (!kept.current || (onScreen && kept.current.pts !== pts)) kept.current = { pts, plot: stackPlot(pts, metric, h.rangeSeconds, max, temp) }
  const { areas, temps, yMax, t1, span } = kept.current.plot
  const now = kept.current.pts[kept.current.pts.length - 1]
  const tempNow = temp ? temp(now) : null
  return (
    <div className="wc-chart" title={note} ref={box}>
      <div className="wc-title">
        <b>{title}</b> <span className="wc-now">{fmt(now.totals[metric])}</span>
        {temp && tempNow !== null && <span className="wc-temp">— {Math.round(tempNow)}°C</span>}
        {badge}
      </div>
      <Plot areas={areas} temps={temps} yTop={axis(yMax)} yMid={axis(yMax / 2)} times={timeLabels(t1, span)} />
      <GroupLegend pts={pts} metric={metric} fmt={fmt} peaks={peaks} />
    </div>
  )
}

function GroupLegend({ pts, metric, fmt, peaks }: { pts: WslPoint[]; metric: WslMetric; fmt: (v: number) => string; peaks?: boolean }) {
  const [all, setAll] = useState(false)
  const groups = useMemo(() => groupsBiggestFirstOtherLast(pts, metric), [pts, metric])
  const named = groups.filter((x) => x.g !== 'Other')
  const shown = named.slice(0, all ? undefined : 3)
  const other = groups.find((x) => x.g === 'Other')
  const hidden = named.length - shown.length
  return (
      <ul className="wc-legend small">
        {shown.map((x) => {
          const idle = x.now < x.peak * 0.05
          return <Legend key={x.g} g={x.g} value={peaks || idle ? `peak ${fmt(x.peak)}` : fmt(x.now)} faint={idle} />
        })}
        {(other || hidden > 0 || all) && (
          <li className="wc-item">
            <i style={{ background: colorOf('Other') }} />
            <button type="button" className="wc-more" data-action="local" onClick={() => setAll(!all)} disabled={hidden <= 0 && !all} title={hidden > 0 ? `Show the ${hidden} smaller groups too` : all ? 'Show the biggest only' : 'The smaller process groups together'}>
              Other {hidden > 0 ? '›' : all ? '‹' : ''}
            </button>
            <span className="wc-val">{other ? fmt(other.now) : ''}</span>
          </li>
        )}
      </ul>
  )
}

const tempY = (c: number) => H - ((Math.min(100, Math.max(20, c)) - 20) / 80) * (H - 2)
const timeLabels = (t1: number, span: number) => [t1 - span, t1].map((t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))

function GpuChart({ h, card }: { h: WslHistory; card: WslSample['gpus'][number] | null }) {
  const pts = h.points.filter((p) => p.gpu !== null)
  if (!pts.length) return null
  const t1 = pts[pts.length - 1].t
  const span = Math.max(1, t1 - pts[0].t, h.rangeSeconds * 1000)
  const x = (t: number) => W - ((t1 - t) / span) * W
  const y = (v: number) => H - (v / 100) * (H - 2)
  const line = pts.map((p) => `${x(p.t).toFixed(1)},${y(p.gpu!).toFixed(1)}`)
  const area = [...line, `${x(t1).toFixed(1)},${H}`, `${x(pts[0].t).toFixed(1)},${H}`].join(' ')
  const now = pts[pts.length - 1]
  const peak = Math.max(...pts.map((p) => p.gpu!))
  return (
    <div className="wc-chart" title={`${card?.name ?? 'GPU'}: DEVBOX’s driver doesn’t say which process uses it, so this is the whole card`}>
      <div className="wc-title">
        <b>GPU</b> <span className="wc-now">{Math.round(now.gpu!)}%</span>
        {now.gpuTemp !== null && <span className="wc-temp">— {Math.round(now.gpuTemp)}°C</span>}
      </div>
      <Plot areas={[{ g: 'GPU', d: area }]} temps={pts.flatMap((p) => (p.gpuTemp === null ? [] : [`${x(p.t).toFixed(1)},${tempY(p.gpuTemp).toFixed(1)}`]))} yTop="100" yMid="50" times={timeLabels(t1, span)} color="var(--wc-0)" />
      <ul className="wc-legend small">
        <Legend g="Busy" value={peak > now.gpu! ? `${Math.round(now.gpu!)}% · peak ${Math.round(peak)}%` : `${Math.round(now.gpu!)}%`} color="var(--wc-0)" />
        {now.vram !== null && <Legend g="VRAM" value={`${bytes(now.vram)}${h.vramTotal ? ` of ${bytes(h.vramTotal)}` : ''}`} color="var(--wc-other)" />}
        {card && <Legend g="Power" value={`${card.power[0].toFixed(0)} of ${card.power[1].toFixed(0)} W`} color="var(--wc-other)" />}
      </ul>
    </div>
  )
}

function Legend({ g, value, faint, color }: { g: string; value: string; faint?: boolean; color?: string }) {
  return (
    <li className="wc-item" title={`${g}: ${value}${UNSPLIT_WHY[g] ? `\n${UNSPLIT_WHY[g]}` : ''}`}>
      <i style={{ background: color ?? colorOf(g) }} />
      <span className="wc-name">{g}</span>
      <span className={`wc-val${faint ? ' muted' : ''}`}>{value}</span>
    </li>
  )
}

function Plot({ areas, temps, yTop, yMid, times, color }: { areas: { g: string; d: string }[]; temps: string[]; yTop: string; yMid: string; times: string[]; color?: string }) {
  return (
    <div className="wc-plot">
      <span className="wc-y" aria-hidden>
        <span>{yTop}</span>
        <span>{yMid}</span>
        <span>0</span>
      </span>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={areas.map((a) => a.g).join(', ')}>
        {areas.map((a) => (
          <polygon key={a.g} points={a.d} style={{ fill: color ?? colorOf(a.g) }} />
        ))}
        {temps.length > 1 && <polyline className="wc-temp-line" points={temps.join(' ')} />}
      </svg>
      {temps.length > 1 && (
        <span className="wc-y wc-y-right" aria-hidden>
          <span>100°</span>
          <span>60°</span>
          <span>20°</span>
        </span>
      )}
      <span className="wc-x" aria-hidden>
        {times.map((t, i) => (
          <span key={i}>{t}</span>
        ))}
      </span>
    </div>
  )
}
