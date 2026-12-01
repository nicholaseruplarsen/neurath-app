import { useState } from 'react'
import { relativeTime } from '@/data/sessions'
import { hubCounts, type HubVerdict, type HubView } from '../../../shared/hub'

const HUB_MARK = { todo: '○', doing: '◐', done: '●' } as const
const HUB_LABEL = { todo: 'To do', doing: 'Working', done: 'Done' } as const

type JudgeAnswer = { ok: true; verdict: HubVerdict } | { ok: false; reason: string }

function Judge({ folder, command, verdict, onRan }: { folder: string; command: string | null; verdict: HubVerdict | null; onRan: () => void }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!command) return <p className="small muted pc-hub-goal">No judge yet. Add a “Judge: &lt;command&gt;” line to hub/HUB.md (tests or the eval script).</p>
  const run = async () => {
    setAsking(false)
    setBusy(true)
    setError(null)
    try {
      const r = await window.neurath.call<JudgeAnswer>('hub.judge', folder)
      if (!r.ok) setError(r.reason)
      onRan()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="pc-hub-judge">
      <p className="small muted">
        Judge: <code>{command}</code>
        {verdict && (
          <>
            {' · '}
            <span className={verdict.ok ? 'pc-hub-pass' : 'pc-hub-fail'} title={verdict.tail || undefined}>
              {verdict.ok ? 'passed' : `failed (exit ${verdict.code ?? 'none'})`}
            </span>{' '}
            {relativeTime(verdict.at)}
            {verdict.command !== command && ' (an older command)'}
          </>
        )}
      </p>
      {asking ? (
        <p className="small">
          Run <code>{command}</code> in {folder}?{' '}
          <button type="button" className="btn btn-sm" onClick={() => void run()}>Run</button>{' '}
          <button type="button" className="btn btn-ghost btn-sm" data-action="local" onClick={() => setAsking(false)}>Cancel</button>
        </p>
      ) : (
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} data-action="local" onClick={() => setAsking(true)} title={busy ? 'The judge is running' : 'Run the judge command and record the verdict in hub/judge.json'}>
          {busy ? 'Judging…' : 'Run judge'}
        </button>
      )}
      {error && <p className="small" role="alert">{error}</p>}
    </div>
  )
}

export function HubBoard({ view, onChanged }: { view: Extract<HubView, { ok: true }>; onChanged: () => void }) {
  const { hub, folder } = view
  const n = hubCounts(hub)
  return (
    <section className="pc-group pc-hub" aria-label={`Shared hub: ${hub.title}`}>
      <h4 title={`${folder}/hub`}>
        {hub.title} <span className="muted">{n.done}/{n.todo + n.doing + n.done} done</span>
      </h4>
      {hub.goal && <p className="small muted pc-hub-goal">{hub.goal}</p>}
      <Judge folder={folder} command={hub.judge} verdict={hub.verdict} onRan={onChanged} />
      {!hub.seats.length && <p className="small muted pc-hub-goal">No seats yet. Each person adds hub/seats/&lt;name&gt;.md.</p>}
      {hub.seats.map((s) => (
        <div key={s.who} className="pc-hub-seat">
          <div className="pc-hub-who">
            {s.who}
            {s.mandate && <span className="muted small"> · {s.mandate}</span>}
          </div>
          {s.items.length ? (
            <ul>
              {s.items.map((i, k) => (
                <li key={k} className={`pc-hub-item is-${i.state}`} title={HUB_LABEL[i.state]}>
                  <span aria-label={HUB_LABEL[i.state]}>{HUB_MARK[i.state]}</span> {i.text}
                  {i.finding && <div className="small muted">{i.finding}</div>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="small muted">No items.</p>
          )}
        </div>
      ))}
      <div className="pc-hub-seat">
        <div className="pc-hub-who">Shared from chats <span className="muted small">{hub.log.length}</span></div>
        {hub.log.length ? (
          <ul>
            {hub.log.slice(0, 10).map((e) => (
              <li key={e.file} className="pc-hub-item" title={e.text}>
                {e.title} <span className="muted small">· {e.who} · {relativeTime(e.at)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">Nothing shared yet. An agent adds a chat’s summary with hub.publish.</p>
        )}
      </div>
    </section>
  )
}
