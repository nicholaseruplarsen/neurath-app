import { useMemo, useState } from 'react'
import { usePolled } from '@/data/polled'
import { useTeam } from '@/data/team'
import { relativeTime } from '@/data/sessions'
import { openPost, openTrackerRun } from '@/data/tracker'
import type { KbIndex } from '../../../shared/kb'
import type { TrackerRunRow, TrackerTree } from '../../../shared/tracker'
import '@/styles/team.css'
import { boardTracks, buildBoard, formatMetric, linksOf, runLabel, type TeamBoard } from '../../../shared/team-board'

const ago = (ms: number | null) => (ms ? relativeTime(new Date(ms).toISOString()) : 'never')
const initials = (n: string) => n.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()

function Hero({ board, title, goal }: { board: TeamBoard; title: string; goal: string }) {
  const m = board.metric
  const b = board.best
  return <header className="tm-hero">
    <div className="tm-hero-text">
      <h1>{title}</h1>
      {goal && <p className="tm-goal">{goal}</p>}
    </div>
    <div className="tm-score" aria-label="Best score">
      {m && b ? <>
        <div className="tm-score-value">{formatMetric(b.value, m)}</div>
        <div className="tm-score-label">{m.label}</div>
        <button type="button" className="tm-link small" data-action="ui.openTrackerRun" title={`Open ${b.run.name} in the Tracker`} onClick={() => openTrackerRun(b.run.id)}>{runLabel(b.run)} · {b.track} · {ago(b.run.start)}</button>
      </> : <div className="tm-score-label">{m ? `No run reports ${m.label} yet` : 'No score metric set for this project'}</div>}
    </div>
  </header>
}

function Stats({ board }: { board: TeamBoard }) {
  const cells: [string, string][] = [
    ['Runs', String(board.runs)],
    ['Questions answered', `${board.answered}/${board.tracks.length}`],
    ['Shared notes', String(board.notes.length)],
    ['Last run', ago(board.lastRun)],
  ]
  return <dl className="tm-stats">{cells.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
}

function Tracks({ board }: { board: TeamBoard }) {
  if (!board.tracks.length) return <p className="small muted">No experiments linked to this project.</p>
  return <ol className="tm-tracks">{board.tracks.map(({ track: t, best, selection }) => <li key={selection} className={`tm-track ${t.answer ? 'is-answered' : ''}`}>
    <div className="tm-track-head">
      <span className="tm-dot" aria-hidden />
      <span className="tm-track-name">{t.name}</span>
      <span className="muted small">{t.runs} runs · {ago(t.last)}</span>
      {best !== null && board.metric && <span className="tm-track-best" title={`Best ${board.metric.label}`}>{formatMetric(best, board.metric)}</span>}
    </div>
    {t.question && <p className="tm-q">{t.question}</p>}
    {t.answer ? <p className="tm-a">{t.answer}{t.answerPost && <> <button type="button" className="tm-link" data-action="ui.openNote" title={`Open ${t.answerPost} in Notes`} onClick={() => openPost(t.answerPost!)}>Read</button></>}</p>
      : <p className="tm-a muted">Open question</p>}
  </li>)}</ol>
}

function Scoreboard({ board }: { board: TeamBoard }) {
  const m = board.metric
  if (!m || !board.scoreboard.length) return <p className="small muted">{m ? `No run reports ${m.label} yet.` : 'Set a score metric to rank runs.'}</p>
  const top = board.scoreboard[0].value
  return <table className="tm-board">
    <thead><tr><th scope="col">#</th><th scope="col">Run</th><th scope="col">Experiment</th><th scope="col">When</th><th scope="col" className="num">{m.label}</th></tr></thead>
    <tbody>{board.scoreboard.map((r, i) => <tr key={r.run.id}>
      <td className="muted">{i + 1}</td>
      <td><button type="button" className="tm-link" data-action="ui.openTrackerRun" title={r.run.name} onClick={() => openTrackerRun(r.run.id)}>{runLabel(r.run)}</button></td>
      <td className="muted">{r.track}</td>
      <td className="muted">{ago(r.run.start)}</td>
      <td className="num"><span className="tm-bar" style={{ ['--w' as string]: `${m.lower || top <= 0 ? 100 : Math.max(4, (100 * r.value) / top)}%` }} />{formatMetric(r.value, m)}</td>
    </tr>)}</tbody>
  </table>
}

function People({ board }: { board: TeamBoard }) {
  return <ul className="tm-people">{board.people.map(p => <li key={p.id} className={`tm-person is-${p.kind}`}>
    <span className="tm-avatar" aria-hidden>{initials(p.name)}</span>
    <div>
      <div className="tm-person-name">{p.name} <span className="muted small">{p.kind === 'agent' ? 'agent' : 'teammate'}</span></div>
      <div className="small muted">{p.on ?? 'Nothing claimed yet'}{p.last ? ` · ${relativeTime(p.last)}` : ''}{p.notes ? ` · ${p.notes} ${p.notes === 1 ? 'note' : 'notes'}` : ''}</div>
    </div>
  </li>)}</ul>
}

function Notes({ board }: { board: TeamBoard }) {
  if (!board.notes.length) return <p className="small muted">No notes linked to this project.</p>
  return <ul className="tm-notes">{board.notes.slice(0, 12).map(n => <li key={n.id}>
    <button type="button" className="tm-note" data-action="ui.openNote" title={n.summary || `Open ${n.id} in Notes`} onClick={() => openPost(n.id)}>
      <span className="tm-note-title">{n.title}</span>
      <span className="small muted">{n.updatedBy ?? n.createdBy ?? 'unknown'} · {relativeTime(n.updated)}{n.comments ? ` · ${n.comments} comments` : ''}</span>
    </button>
  </li>)}</ul>
}

export function Team() {
  const team = useTeam()
  const tree = usePolled('tracker.tree', () => window.neurath.call<TrackerTree>('tracker.tree'), 60_000)
  const kb = usePolled('kb.list', () => window.neurath.call<KbIndex>('kb.list'), 60_000)
  const state = team.value?.ok ? team.value.state : null
  const [pick, setPick] = useState<string | null>(null)
  const project = state?.projects.find(p => p.id === pick) ?? state?.projects[0] ?? null
  const tracks = useMemo(() => (project && tree.value ? boardTracks(tree.value.projects, linksOf(project)) : []), [project, tree.value])
  const selections = tracks.map(t => t.selection).join(',')
  const runs = usePolled(`team.runs:${selections}`, async () => {
    const out: Record<string, TrackerRunRow[]> = {}
    await Promise.all(tracks.map(async t => { out[t.selection] = (await window.neurath.call<{ rows: TrackerRunRow[] }>('tracker.runs', t.selection)).rows }))
    return out
  }, 60_000)
  const board = project && state ? buildBoard({ project, members: state.members, tracks, runs: runs.value ?? {}, posts: kb.value?.posts ?? [] }) : null
  const err = team.error ?? (team.value && !team.value.ok ? team.value.reason : null)
  return <section className="screen team-screen">
    {state && state.projects.length > 1 && <div className="tm-switch" role="tablist" aria-label="Team projects">
      {state.projects.map(p => <button key={p.id} type="button" role="tab" aria-selected={p.id === project?.id} className={`tm-tab ${p.id === project?.id ? 'is-on' : ''}`} data-action="local" title={p.goal || p.title} onClick={() => setPick(p.id)}>{p.title}</button>)}
    </div>}
    {err ? <p role="alert">{err} <button type="button" className="btn btn-ghost btn-sm" onClick={() => void team.reload()}>Retry</button></p>
      : !team.value?.ok ? <p className="muted">Loading the team workspace…</p>
      : !project || !board ? <p className="muted">No team projects yet.</p>
      : <>
        <Hero board={board} title={project.title} goal={project.goal} />
        <Stats board={board} />
        {(tree.error || kb.error || runs.error) && <p role="alert" className="small">Some data didn’t load: {tree.error ?? kb.error ?? runs.error}</p>}
        <div className="tm-grid">
          <section aria-label="Experiments" className="tm-col-main">
            <h2>Experiments</h2>
            <Tracks board={board} />
            <h2>Scoreboard</h2>
            {!runs.loaded && tracks.length ? <p className="small muted">Loading runs…</p> : <Scoreboard board={board} />}
          </section>
          <aside className="tm-col-side">
            <section aria-label="Who’s working"><h2>Who’s working</h2><People board={board} /></section>
            <section aria-label="Shared notes"><h2>Shared notes</h2><Notes board={board} /></section>
          </aside>
        </div>
        <p className="small muted tm-foot">Local only: stored in <code>{team.value.dir}</code>. Adriaan and Oliver can’t reach it yet.</p>
      </>}
  </section>
}
