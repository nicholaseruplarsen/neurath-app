import { WslCharts } from '@/components/WslCharts'
import { WslCoreTiles, WslProcs } from '@/components/WslPanels'
import { usePersistentState } from '@/data/persist'
import { useScrollMemory } from '@/data/scroll'
import { WSL_RANGES, WSL_RANGE_KEY, useWslLive, type WslRange } from '@/data/wsl'

export function WslArea() {
  const { ref, onScroll } = useScrollMemory('harness:wsl', true)
  return (
    <div className="area-speed-scroll" ref={ref} onScroll={onScroll}>
      <WslMonitor />
    </div>
  )
}

export function WslMonitor() {
  const live = useWslLive()
  const [saved, setRange] = usePersistentState<WslRange>(WSL_RANGE_KEY, '2m')
  const range = WSL_RANGES.find((r) => r.key === saved) ?? WSL_RANGES[0]
  const { samples, view } = live
  const s = samples[samples.length - 1] ?? null

  if (!s) {
    return (
      <div className="wm" data-testid="wsl-monitor">
        <p className={`wm-empty small${live.error ? ' is-error' : ' muted'}`}>
          {live.backendPredatesStream
            ? 'The backend your window runs doesn’t have the DEVBOX stream yet. It arrives once this change reaches dev and the backend restarts; this asks again every 15 s.'
            : live.error
              ? `Can’t reach the stream: ${live.error}. Trying again on its own.`
              : view?.reason
                ? `Can’t stream from ${view.host}: ${view.reason}. Trying again on its own.`
                : `Starting btop-graphs on ${view?.host ?? 'devbox'}…`}
        </p>
      </div>
    )
  }

  const stale = live.stale
  const at = new Date(view?.lastAt ?? s.receivedAt)
  const status = stale
    ? `${!live.error && view?.linkUp ? `${view.host} reachable, btop-graphs stream down` : 'Disconnected'}${live.error ? `: ${live.error}` : view?.reason ? `: ${view.reason}` : ''} · last sample ${at.toLocaleTimeString()}`
    : `Live · btop-graphs on ${view?.host ?? 'devbox'}, every ${((view?.stepMs ?? 2000) / 1000).toFixed(0)} s${view?.cost !== null && view?.cost !== undefined ? ` · btop-graphs costs ${view.cost.toFixed(1)} % of one core` : ''}`

  return (
    <div className={`wm${stale ? ' is-stale' : ''}`} data-testid="wsl-monitor">
      <p className={`wm-status small${stale ? ' is-off' : ''}`} role="status" title={stale ? 'Values are the last ones received, greyed until the stream is back' : `btop-graphs --stream ${view?.stepMs ?? 2000} over one ssh to ${view?.host ?? 'devbox'}`}>
        <span className="wm-dot" aria-hidden />
        <span className="wm-status-text">{status}</span>
        <span className="view-switch wc-range" role="tablist" aria-label="Range">
          {WSL_RANGES.map((r) => (
            <button key={r.key} type="button" role="tab" aria-selected={r.key === range.key} className={r.key === range.key ? 'is-on' : undefined} onClick={() => setRange(r.key)} title={`The last ${r.key}`}>
              {r.key}
            </button>
          ))}
        </span>
      </p>
      <div className="wm-section">
        <WslCharts live={live} range={range.s} cores={<WslCoreTiles s={s} />} procs={{ id: 'procs', title: 'Busiest processes', node: <WslProcs s={s} /> }} />
      </div>
    </div>
  )
}
