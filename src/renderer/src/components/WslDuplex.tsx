import type { ReactNode } from 'react'
import { rate } from '@/data/wsl'
import type { WslHistory, WslSample } from '../../../shared/wsl-monitor'

const W = 600
const short = (v: number) => rate(v).replace(/\s*([KMGT]?)B\/s$/, '$1').replace(/\.\d+(?=[KMGT]?$)/, (d) => (d.length > 2 ? '' : d))
const H = 60

export function WslDuplex({ h, metric, title, labels, note, samples, children }: { h: WslHistory; metric: 'io' | 'net'; title: string; labels: [string, string]; note: string; samples: WslSample[]; children?: ReactNode }) {
  const s = samples[samples.length - 1] ?? null
  const held = h.points.filter((p) => p.split)
  const pts = held.length ? held : samples.filter((x) => x.t > (s?.t ?? 0) - h.rangeSeconds * 1000).map((x) => ({ t: x.receivedAt, split: { io: x.io, net: x.net } }))
  const nowPair = s ? s[metric] : pts.length ? pts[pts.length - 1].split![metric] : null
  if (!pts.length || !nowPair) {
    return (
      <div className="wc-chart" title={note}>
        <div className="wc-title">
          <b>{title}</b>
        </div>
        <p className="wm-empty small muted">Waiting for the first sample…</p>
      </div>
    )
  }
  const peakOf = (i: 0 | 1) => Math.max(...pts.map((p) => p.split![metric][i]))
  const peaks: [number, number] = [peakOf(0), peakOf(1)]
  const yMax = Math.max(peaks[0], peaks[1], 1)
  const t1 = pts[pts.length - 1].t
  const span = Math.max(1, t1 - pts[0].t, h.rangeSeconds * 1000)
  const x = (t: number) => W - ((t1 - t) / span) * W
  const mid = H / 2
  const half = (i: 0 | 1) => {
    const sign = i === 0 ? -1 : 1
    const edge = pts.map((p) => `${x(p.t).toFixed(1)},${(mid + sign * (p.split![metric][i] / yMax) * (mid - 1)).toFixed(1)}`)
    return [...edge, `${x(t1).toFixed(1)},${mid}`, `${x(pts[0].t).toFixed(1)},${mid}`].join(' ')
  }
  const times = [t1 - span, t1].map((t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))
  const used = metric === 'io' && s ? s.disk : null
  return (
    <div className="wc-chart wd" title={note}>
      <div className="wc-title">
        <b>{title}</b>
        {labels.map((l, i) => (
          <span key={l} className={`wd-num is-${i === 0 ? 'in' : 'out'}`} title={`${l} now ${rate(nowPair[i])}, peak ${rate(peaks[i])} in this range`}>
            <i aria-hidden />
            {l} <b>{rate(nowPair[i])}</b>
          </span>
        ))}
      </div>
      <div className="wc-plot">
        <span className="wc-y" aria-hidden>
          <span>{short(yMax)}</span>
          <span>0</span>
          <span>{short(yMax)}</span>
        </span>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${labels[0]} above the line, ${labels[1]} below`} className="wd-svg">
          <polygon className="wd-in" points={half(0)} />
          <polygon className="wd-out" points={half(1)} />
          <line x1="0" x2={W} y1={mid} y2={mid} className="wd-axis" />
        </svg>
        <span className="wc-x" aria-hidden>
          {times.map((t, i) => (
            <span key={i}>{t}</span>
          ))}
        </span>
      </div>
      {used && used[1] > 0 && (
        <div className="wd-usage small" title={`${(used[0] / 1024 ** 3).toFixed(0)} GB of ${(used[1] / 1024 ** 3).toFixed(0)} GB used on devbox’s root disk`}>
          <span className="wd-bar" aria-hidden>
            <span style={{ width: `${Math.min(100, (used[0] / used[1]) * 100)}%` }} />
          </span>
          <span className="muted">
            {Math.round((used[0] / used[1]) * 100)}% used · {((used[1] - used[0]) / 1024 ** 3).toFixed(0)} GB free
          </span>
        </div>
      )}
      {children}
    </div>
  )
}
