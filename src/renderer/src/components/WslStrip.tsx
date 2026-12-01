import { useRef } from 'react'
import { showView, useAreasScope } from '@/data/areas'
import { rate, useWslPaint, useWslSelect, type WslLive } from '@/data/wsl'
import type { WslSample } from '../../../shared/wsl-monitor'

const N = 30
const W = 30
const H = 12

type Row = { k: string; tone: 'up' | 'down'; value: (s: WslSample) => string }
type Pairs = { p: number; label: string; value: (s: WslSample) => string; hot: (s: WslSample) => boolean; data?: (s: WslSample) => number; max?: number; rows?: Row[] }[]

const ramPct = (s: WslSample) => Math.round((s.ram[0] / Math.max(1, s.ram[1])) * 100)
const diskPct = (s: WslSample) => Math.round((s.disk[0] / Math.max(1, s.disk[1])) * 100)

const pairs = (gpu: boolean): Pairs => [
  { p: 1, label: 'CPU', value: (s) => `${s.cpu}%`, hot: (s) => s.cpu >= 90, data: (s) => s.cpu, max: 100 },
  ...(gpu ? [{ p: 2, label: 'GPU', value: (s: WslSample) => `${s.gpus[0]?.util ?? 0}% ${s.gpus[0]?.temp ?? 0}°`, hot: (s: WslSample) => (s.gpus[0]?.util ?? 0) >= 90, data: (s: WslSample) => s.gpus[0]?.util ?? 0, max: 100 }] : []),
  { p: 3, label: 'RAM', value: (s) => `${ramPct(s)}%`, hot: (s) => ramPct(s) >= 90 },
  { p: 5, label: '', value: () => '', hot: (s) => diskPct(s) >= 90, rows: [{ k: 'W', tone: 'up', value: (s) => byteRate(s.io[1]) }, { k: 'R', tone: 'down', value: (s) => byteRate(s.io[0]) }] },
  { p: 4, label: '', value: () => '', hot: () => false, rows: [{ k: '↑', tone: 'up', value: (s) => bitRate(s.net[1] * 8) }, { k: '↓', tone: 'down', value: (s) => bitRate(s.net[0] * 8) }] }
]

function stripTitle(live: WslLive, s: WslSample): string {
  const at = new Date(s.receivedAt).toLocaleTimeString()
  return live.stale
    ? `devbox ${live.view?.linkUp && !live.error ? 'reachable, but its btop-graphs stream is down' : 'disconnected'}${live.error ? `: ${live.error}` : live.view?.reason ? `: ${live.view.reason}` : ''}. Last values, from ${at}. Click for the DEVBOX tab.`
    : `devbox live, every ${((live.view?.stepMs ?? 2000) / 1000).toFixed(0)} s: load ${s.load[0].toFixed(1)} on ${s.cores.length} cores, disk ${diskPct(s)}% full, writing ${rate(s.io[1])}, reading ${rate(s.io[0])}; network ↓ ${rate(s.net[0])} ↑ ${rate(s.net[1])}. Click for the DEVBOX tab.`
}

function sparkPoints(data: number[], max?: number): string {
  if (data.length < 2) return ''
  const top = Math.max(max ?? 0, ...data, 1e-9)
  const step = W / (N - 1)
  const x0 = W - (data.length - 1) * step
  return data.map((v, i) => `${(x0 + i * step).toFixed(1)},${(H - 1 - (Math.max(0, v) / top) * (H - 2)).toFixed(1)}`).join(' ')
}

export function WslStrip() {
  const shape = useWslSelect((l) => ({
    off: l.backendPredatesStream || !!l.view?.unset,
    has: l.samples.length > 0,
    gpu: !!l.samples[l.samples.length - 1]?.gpus[0],
    stale: l.stale,
    lost: !!(l.error || l.view?.reason),
    why: l.error ?? l.view?.reason ?? null,
    down: !l.error && !!l.view?.linkUp ? 'stream down' : 'disconnected'
  }))
  const ref = useRef<HTMLButtonElement>(null)
  const pane = useAreasScope()?.pane
  const shown = pairs(shape.gpu)
  useWslPaint((live) => {
    const el = ref.current
    const s = live.samples[live.samples.length - 1]
    if (!el || !s) return
    const title = stripTitle(live, s)
    if (el.title !== title) {
      el.title = title
      el.setAttribute('aria-label', title)
    }
    const last = live.samples.slice(-N)
    for (const pair of shown) {
      const box = el.querySelector<HTMLElement>(`[data-p="${pair.p}"]`)
      if (!box) continue
      const value = box.querySelector('.wsl-strip-value')
      const text = pair.value(s)
      if (value && value.textContent !== text) value.textContent = text
      pair.rows?.forEach((r, i) => {
        const v = box.querySelector(`[data-r="${i}"] .wsl-strip-num`)
        const t = r.value(s)
        if (v && v.textContent !== t) v.textContent = t
      })
      if (pair.hot(s)) box.dataset.hot = 'true'
      else delete box.dataset.hot
      const line = box.querySelector('polyline')
      const svg = box.querySelector<SVGElement>('svg')
      if (pair.data && line && svg) {
        const pts = sparkPoints(last.map(pair.data), pair.max)
        line.setAttribute('points', pts)
        svg.style.display = pts ? '' : 'none'
      }
    }
  })
  if (shape.off) return null
  const open = () => showView('wsl', pane)
  if (!shape.has)
    return (
      <button type="button" className="wsl-strip no-drag is-stale" onClick={open} title={shape.why ?? 'Starting the stream from devbox…'}>
        <span className="wsl-strip-pair">
          <b>devbox</b> {shape.lost ? shape.down : '…'}
        </span>
      </button>
    )
  return (
    <button ref={ref} type="button" className={`wsl-strip no-drag${shape.stale ? ' is-stale' : ''}`} onClick={open}>
      {shape.stale && <span className="wsl-strip-off">{shape.down}</span>}
      {shown.map((pair) => (
        <span key={`${pair.p}${pair.rows ? 'stack' : ''}`} className="wsl-strip-pair" data-p={pair.p}>
          {pair.label && <b>{pair.label}</b>}
          {pair.rows ? (
            <span className="wsl-strip-stack">
              {pair.rows.map((r, i) => (
                <span key={r.k} data-r={i} className="wsl-strip-row">
                  <i className={`is-${r.tone}`}>{r.k}</i>
                  <span className="wsl-strip-num" />
                </span>
              ))}
            </span>
          ) : (
            <span className="wsl-strip-value" />
          )}
          {pair.data && (
            <svg className="wsl-strip-spark" viewBox={`0 0 ${W} ${H}`} aria-hidden>
              <polyline />
            </svg>
          )}
        </span>
      ))}
    </button>
  )
}

function scaled(n: number, unit: string): string {
  const [d, p] = n >= 1e9 ? [1e9, 'G'] : n >= 1e6 ? [1e6, 'M'] : n >= 1e3 ? [1e3, 'K'] : [1, '']
  const v = n / d
  return `${v < 10 && d > 1 ? v.toFixed(1) : Math.round(v)} ${p}${unit}`
}
const byteRate = (n: number) => scaled(Math.max(0, n), 'B/s')
const bitRate = (n: number) => scaled(Math.max(0, n), 'b/s')
