import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '@/components/icons'
import { useFollowBottom } from '@/data/follow-bottom'
import { usePersistentState } from '@/data/persist'
import { LOG_QUERY_KEY, count } from '@/data/run-dashboard'
import { everyVisible } from '@/data/visible'
import type { TrackerLogLine, TrackerLogs } from '../../../shared/tracker'
import '@/styles/run-logs.css'

const PAGE = 2000
const KEEP = 20_000
const LIVE_EVERY_MS = 3000

interface Held {
  lines: TrackerLogLine[]
  total: number
}

const held = new Map<string, Held>()

function sinceStartClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const mm = String(Math.floor((s % 3600) / 60))
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${mm.padStart(2, '0')}:${ss}` : `${mm}:${ss}`
}

const fetchLogs =(id: string, after: number | null, tail: number | null) => window.neurath.call<TrackerLogs>('tracker.logs', id, after, tail)

export function RunLogs({ id, live, paused, start }: { id: string; live: boolean; paused: boolean; start: number | null }) {
  const [log, setLog] = useState<Held | null>(() => held.get(id) ?? null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [q, setQ] = usePersistentState<string>(LOG_QUERY_KEY, '')
  const body = useRef<HTMLPreElement>(null)
  const inFlight = useRef(false)

  const put = useCallback(
    (next: Held) => {
      held.set(id, next)
      setLog(next)
    },
    [id]
  )

  const pull = useCallback(async () => {
    if (inFlight.current) return
    inFlight.current = true
    try {
      let cur = held.get(id) ?? null
      if (!cur) {
        const r = await fetchLogs(id, null, PAGE)
        cur = { lines: r.lines, total: r.total }
      } else {
        for (let page = 0; page < 10; page++) {
          const after = cur.lines.length ? cur.lines[cur.lines.length - 1][0] : 0
          const r = await fetchLogs(id, after, null)
          const lines: TrackerLogLine[] = r.lines.length ? [...cur.lines, ...r.lines] : cur.lines
          cur = { lines: lines.length > KEEP ? lines.slice(lines.length - KEEP) : lines, total: r.total }
          if (!r.more) break
        }
      }
      put(cur)
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      inFlight.current = false
    }
  }, [id, put])

  useEffect(() => {
    setLog(held.get(id) ?? null)
    void pull()
    if (!live || paused) return
    return everyVisible(() => void pull(), LIVE_EVERY_MS)
  }, [id, live, paused, pull])

  const first = log?.lines[0]?.[0] ?? null
  const earlier = async () => {
    if (!log || first === null || first <= 1) return
    setBusy(true)
    try {
      const r = await fetchLogs(id, Math.max(0, first - 1 - PAGE), null)
      put({ lines: [...r.lines.filter((l) => l[0] < first), ...log.lines], total: Math.max(log.total, r.total) })
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const needle = q.trim().toLowerCase()
  const shown = useMemo(() => (log ? (needle ? log.lines.filter((l) => l[3].toLowerCase().includes(needle)) : log.lines) : []), [log, needle])
  const follow = useFollowBottom(body, [shown.length], `${id}:${needle}`)
  const t0 = start ?? log?.lines[0]?.[2] ?? null

  const download = () => {
    if (!log) return
    const url = URL.createObjectURL(new Blob([log.lines.map((l) => (l[1] === 'stderr' ? `[stderr] ${l[3]}` : l[3])).join('\n') + '\n'], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `${id.slice(0, 8)}-console.log`
    a.click()
    URL.revokeObjectURL(url)
  }

  if (!log)
    return (
      <p className={error ? 'cp-error' : 'muted rc-none'} role={error ? 'alert' : 'status'}>
        {error ? (
          <>
            Can’t read the console log: {error}{' '}
            <button type="button" className="wr-link" onClick={() => void pull()}>
              Try again
            </button>
          </>
        ) : (
          'Reading the console log…'
        )}
      </p>
    )

  if (!log.total)
    return (
      <p className="muted rc-none">
        {live
          ? 'No console lines yet. Lines show here within a few seconds of the run printing them.'
          : 'No console lines for this run. Runs launched with rsrun (rsrun --project <experiment> -- python train.py) have their stdout and stderr captured here.'}
      </p>
    )

  const hidden = first !== null && first > 1 ? first - 1 : 0
  return (
    <section className="rd-log-wrap" aria-label="Console output">
      <div className="rd-log-bar">
        <input
          className="input input-sm rd-filter"
          placeholder={`Filter ${count(log.lines.length)} lines`}
          value={q}
          aria-label="Filter console lines"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && setQ('')}
        />
        <span className="muted rd-log-n" role="status">
          {needle ? `${count(shown.length)} of ${count(log.lines.length)} lines match` : `${count(log.total)} lines`}
          {live && !paused ? ' · live' : live ? ' · paused' : ''}
        </span>
        <span className="cp-spacer" />
        {hidden > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" data-action="tracker.logs" disabled={busy} title={`Read the ${count(Math.min(PAGE, hidden))} lines before these (${count(hidden)} not shown)`} onClick={() => void earlier()}>
            {busy ? 'Reading…' : `Show earlier (${count(hidden)})`}
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-sm rd-icon" data-action="tracker.logs" aria-label="Read the log again now" title="Read new lines now" onClick={() => void pull()}>
          <Icon name="refresh" size={14} />
        </button>
        <button type="button" className="btn btn-secondary btn-sm" data-action="local" title={`Save the ${count(log.lines.length)} lines shown as a text file`} onClick={download}>
          <Icon name="download" size={13} /> Download
        </button>
      </div>
      {error && <p className="runs-warn">New lines didn’t load: {error}</p>}
      <pre className="rd-log" ref={body} onScroll={follow.onScroll} tabIndex={0} aria-label="Console lines, newest last">
        {shown.length
          ? shown.map((l) => (
              <span key={l[0]} className={`rd-log-line${l[1] === 'stderr' ? ' is-stderr' : ''}`}>
                <span className="rd-log-t" title={`${new Date(l[2]).toLocaleString()} · line ${l[0]}${l[1] === 'stderr' ? ' · stderr' : ''}`}>
                  {t0 !== null ? sinceStartClock(l[2] - t0) : ''}
                </span>
                {l[3]}
                {'\n'}
              </span>
            ))
          : <span className="muted">No line matches “{q}”.</span>}
      </pre>
      {follow.missed && (
        <button type="button" className="btn btn-secondary btn-sm rd-log-jump" data-action="local" onClick={follow.toBottom}>
          New lines below ↓
        </button>
      )}
    </section>
  )
}
