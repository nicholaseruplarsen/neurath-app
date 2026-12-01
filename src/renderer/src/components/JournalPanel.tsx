import { useEffect, useState } from 'react'
import { usePolled } from '@/data/polled'
import { JOURNAL_KIND, STAGE_LABEL, stageSegments, timedInputs, type JEvent } from '@/data/journal-format'
import { LAG_EVENT, journalRecording, journalWrites, pinLag, useJournalPick } from '@/data/journal'
import type { JournalStat, JournalView } from '../../../shared/journal'

const SHOWN_MS = 5 * 60_000
const ROWS = 40

export function JournalPanel() {
  const rows = useJournalPick((ring) => timedInputs(ring, SHOWN_MS).slice(0, ROWS))
  const { value: view, error } = usePolled('journal.view', () => window.neurath.call<JournalView | null>('journal.view'), 60_000)
  const [pinning, setPinning] = useState<string | null>(null)
  const scale = Math.max(200, ...rows.map((e) => e.d ?? 0))
  const pin = () => {
    setPinning('Pinning…')
    pinLag().then(
      (r) => setPinning(r.chat ? 'Pinned; Speed has it' : `Pinned in ${r.path}`),
      (e: Error) => setPinning(`Couldn’t pin: ${e.message}`)
    )
  }
  return (
    <section className="sp-section jr" aria-label="Window responsiveness">
      <div className="jr-head">
        <h4 className="sp-h">Window: input to answer</h4>
        <button type="button" className="btn btn-sm" onClick={pin} disabled={!journalWrites} title={journalWrites ?'Keeps the last 30 s in full and sends them to Speed (⌘⇧L anywhere)' : 'Only the Neurath window keeps a journal'}>
          It lagged just now <kbd>⌘⇧L</kbd>
        </button>
      </div>
      {pinning && <p className="muted small">{pinning}</p>}
      {!journalRecording ? (
        <p className="muted small">Only the Neurath window keeps a journal; this page is in a browser.</p>
      ) : rows.length === 0 ? (
        <p className="muted small">No input in the last 5 minutes. Click, switch tabs or open a chat, and it shows here, timed.</p>
      ) : (
        <ol className="jr-rows">
          {rows.map((e, i) => (
            <InputRow key={`${e.t}:${i}`} e={e} scale={scale} />
          ))}
        </ol>
      )}
      <ul className="jr-legend" aria-label="Stages">
        {Object.entries(STAGE_LABEL).map(([k, label]) => (
          <li key={k}>
            <span className="jr-swatch" data-stage={k} />
            {label}
          </li>
        ))}
      </ul>
      {error && <p className="hx-agents-error small">Can’t read the journal: {error}</p>}
      {view && <Today view={view} />}
    </section>
  )
}

function InputRow({ e, scale }: { e: JEvent; scale: number }) {
  const segs = stageSegments(e)
  const calls = [...(e.c ?? [])].sort((a, b) => b[2] - a[2]).slice(0, 4)
  const slow = (e.d ?? 0) > (e.k === 'o' ? 200 : 100)
  const title = [
    `${JOURNAL_KIND[e.k] ?? e.k} ${e.a ?? ''} on ${e.s ?? '?'}${e.to && e.to !== e.s ? ` → ${e.to}` : ''}`,
    ...segs.map((s) => `${STAGE_LABEL[s.stage]}: ${s.to} ms`),
    ...calls.map((c) => `${c[0]}: ${c[2]} ms at +${c[1]}${c[3] ? `, ${Math.round(c[3] / 1024)} KB` : ''}`),
    e.lt ? `${e.lt[0]} long frames, ${e.lt[1]} ms` : '',
    e.rc ? `${e.rc[0]} React commits, ${e.rc[1]} ms` : '',
    ...Object.entries((e.rp ?? {}) as Record<string, [number, number]>)
      .sort((a, b) => b[1][1] - a[1][1])
      .slice(0, 4)
      .map(([id, [n, ms]]) => `  ${id}: ${n} renders, ${Math.round(ms)} ms`),
    e.mn ? `${e.mn} messages` : ''
  ]
    .filter(Boolean)
    .join('\n')
  return (
    <li className="jr-row" title={title}>
      <span className="jr-when">{new Date(e.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}</span>
      <span className="jr-what sp-ellipsis">
        <span className="muted">{JOURNAL_KIND[e.k] ?? e.k}</span> {e.a}
        {e.to && e.to !== e.s ? <span className="muted"> → {e.to}</span> : null}
        {e.n && e.n > 1 ? <span className="muted"> ×{e.n}</span> : null}
      </span>
      <span className={`sp-time jr-ms${slow ? ' is-slow' : ''}`}>{e.d} ms</span>
      <span className="jr-track">
        {segs.map((s) => (
          <span key={s.stage} className="jr-seg" data-stage={s.stage} style={{ left: `${(100 * s.from) / scale}%`, width: `${Math.max(0.5, (100 * (s.to - s.from)) / scale)}%` }} />
        ))}
        {calls.map((c, i) => (
          <span key={i} className="jr-call" style={{ left: `${(100 * c[1]) / scale}%`, width: `${Math.max(0.5, (100 * c[2]) / scale)}%` }} />
        ))}
      </span>
    </li>
  )
}

function Today({ view }: { view: JournalView }) {
  const s = view.today ?? view.yesterday
  const before = new Map((view.today ? view.yesterday : null)?.actions.map((a) => [a.key, a]) ?? [])
  if (!s || !s.inputs) return <p className="muted small">Nothing on disk yet ({Math.round(view.bytes / 1024)} KB in {view.dir}).</p>
  const j = s.jank
  return (
    <>
      <h4 className="sp-h">Slowest inputs {view.today ? 'today' : 'yesterday'} (p50 / p95)</h4>
      <ul className="jr-stats">
        {s.actions.slice(0, 10).map((a) => (
          <StatRow key={a.key} a={a} before={before.get(a.key)} />
        ))}
      </ul>
      <p className="muted small">
        {s.inputs} inputs · idle: {j.longFrames} long frames, {Math.round(j.blockedMs / 1000)} s blocked, worst gap {j.worstGap} ms
        {j.heapMb !== null ? ` · heap ${j.heapMb} MB` : ''}
        {j.dom !== null ? ` · ${j.dom} DOM nodes` : ''}
        {j.restartsPerHour ? ` · backend restarts ${j.restartsPerHour.last}/h (peak ${j.restartsPerHour.peak})` : ''} · {Math.round(view.bytes / 1024)} KB on disk
      </p>
    </>
  )
}

function StatRow({ a, before }: { a: JournalStat; before?: JournalStat }) {
  const [kind, ...rest] = a.key.split(':')
  const delta = before?.p50 != null && a.p50 != null ? a.p50 - before.p50 : null
  return (
    <li title={a.waited ? `Waited longest on ${a.waited}` : undefined}>
      <span className="sp-ellipsis">
        <span className="muted">{JOURNAL_KIND[kind] ?? kind}</span> {rest.join(':')}
      </span>
      <span className="muted">×{a.n}</span>
      <span className="sp-time">
        {a.p50} / {a.p95} ms
        {delta !== null && Math.abs(delta) >= 20 && <span className={delta > 0 ? ' jr-worse' : ' jr-better'}> {delta > 0 ? `+${delta}` : delta}</span>}
      </span>
    </li>
  )
}

export function LagNotice() {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const on = (ev: Event) => {
      const d = (ev as CustomEvent<{ ok: boolean; chat?: string | null; path?: string; error?: string }>).detail
      setText(d.ok ? (d.chat ? 'Pinned the last 30 s; Speed is looking at it' : `Pinned the last 30 s in ${d.path}`) : `Couldn’t pin the last 30 s: ${d.error}`)
      clearTimeout(timer)
      timer = setTimeout(() => setText(null), 5000)
    }
    window.addEventListener(LAG_EVENT, on)
    return () => {
      window.removeEventListener(LAG_EVENT, on)
      clearTimeout(timer)
    }
  }, [])
  return (
    <div className={`jr-notice${text ? ' is-shown' : ''}`} role="status" aria-live="polite">
      {text}
    </div>
  )
}
