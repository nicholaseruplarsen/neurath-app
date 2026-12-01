import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { ContextMenu } from '@/components/ContextMenu'
import { PaneResizer } from '@/components/PaneResizer'
import { TrackerChart, type ChartSeries } from '@/components/TrackerChart'
import type { MenuItem } from '@/data/menu'
import { usePersistentState } from '@/data/persist'
import { num, when } from '@/data/platform'
import { useScrollMemory } from '@/data/scroll'
import { RunPage } from '@/components/TrackerRun'
import { RunCardView } from '@/components/RunCardView'
import { TrackOverview } from '@/components/TrackOverview'
import {
  HIDDEN_LABEL,
  TRACKER_CHART_QUERY_KEY,
  TRACKER_COLUMNS_KEY,
  TRACKER_FOLDED_KEY,
  TRACKER_HIDDEN_KEY,
  TRACKER_LIST_WIDTH_KEY,
  TRACKER_OPEN_KEY,
  TRACKER_PICKED_KEY,
  TRACKER_QUERY_KEY,
  TRACKER_RUN_QUERY_KEY,
  TRACKER_SELECTION_KEY,
  TRACKER_SORT_KEY,
  TRACKER_VIEW_KEY,
  ago,
  colorOf,
  columnLabel,
  openPost,
  openTrackerRun,
  useTrackerCurves,
  useTrackerRuns,
  useTrackerTree
} from '@/data/tracker'
import type { TrackerRunRow, TrackerRuns, TrackerStatus, TrackerTrack, TrackerTree } from '../../../shared/tracker'
import '@/styles/runs.css'
import '@/styles/tracker.css'

const RUN_HASH = /^#\/tracker\/(card:[\w.-]+|[0-9a-f]{8,64})/i
const CHARTS_SHOWN = 12
const AUTO_CHART = 8

const selectionOf = (t: TrackerTrack) => `${t.project}/${t.key}`

export function ResearchTracker({ demo }: { demo: boolean }) {
  const tree = useTrackerTree()
  const [selection, setSelection] = usePersistentState<string | null>(TRACKER_SELECTION_KEY, null)
  const [open, setOpen] = usePersistentState<string | null>(TRACKER_OPEN_KEY, null)
  const [listW, setListW] = usePersistentState<number | null>(TRACKER_LIST_WIDTH_KEY, null)
  useEffect(() => {
    const follow = () => {
      const linked = window.location.hash.match(RUN_HASH)?.[1]
      if (linked) setOpen(linked)
    }
    follow()
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [])
  const tracks = useMemo(() => (tree.value?.projects ?? []).flatMap((p) => p.tracks), [tree.value])
  const sel = selection ?? (tracks.find((t) => t.runs > t.hidden) ?? tracks.find((t) => t.runs))?.project + '/' + (tracks.find((t) => t.runs > t.hidden) ?? tracks.find((t) => t.runs))?.key
  const current = tracks.find((t) => selectionOf(t) === sel) ?? null
  const choose = (s: string) => {
    setSelection(s)
    setOpen(null)
    if (RUN_HASH.test(window.location.hash)) history.replaceState(null, '', '#/tracker')
  }
  const close = () => {
    setOpen(null)
    if (RUN_HASH.test(window.location.hash)) history.replaceState(null, '', '#/tracker')
  }

  return (
    <div className="screen wro runs tk screen-orch-main" style={{ '--runs-list': listW ? `${listW}px` : '300px' } as CSSProperties}>
      <header className="rp-head runs-head drag">
        <span className="cp-spacer" />
        {!demo && <SyncState status={tree.value?.status ?? null} reload={() => void tree.reload()} />}
      </header>
      {demo ? (
        <p className="cp-empty muted">The tracker holds your real runs, so it isn’t part of the demo.</p>
      ) : !tree.value ? (
        tree.error ? (
          <p className="cp-error" role="alert">
            Can’t read the tracker copy: {tree.error}{' '}
            <button type="button" className="wr-link" onClick={() => void tree.reload()}>
              Try again
            </button>
          </p>
        ) : (
          <p className="cp-empty muted">Opening the local copy of the tracker…</p>
        )
      ) : (
        <div className="runs-body">
          <aside className="runs-side">
            <TrackList tree={tree.value} selection={sel} choose={choose} />
            <PaneResizer setWidth={setListW} label="Resize the track list" flip min={200} keep={300} />
          </aside>
          {open?.startsWith('card:') ? (
            <CardPage key={open} id={open.slice(5)} back={current ? current.name : 'runs'} close={close} />
          ) : open ? (
            <RunPage key={open} id={open} back={current ? current.name : 'runs'} close={close} onTrack={(s) => s !== sel && setSelection(s)} />
          ) : current ? (
            <TrackPage key={sel} track={current} selection={sel} />
          ) : (
            <div className="rc-detail">
              <p className="cp-empty muted">{tracks.length ? 'Pick a track on the left to see its runs.' : 'The tracker has no runs yet. Runs appear here as projects log them.'}</p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function CardPage({ id, back, close }: { id: string; back: string; close: () => void }) {
  useEffect(() => {
    const esc = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && !(e.target as HTMLElement)?.closest('input, textarea, [role="dialog"], [role="menu"]') && close()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [])
  return (
    <div className="tk-main tk-card-page">
      <button type="button" className="btn btn-ghost btn-sm tk-back" data-action="local" title="Back to the runs table (Escape)" onClick={close}>
        ← {back}
      </button>
      <p className="muted small tk-card-note">This run has only a platform card: it logged nothing to the tracker, so there are no tracker curves.</p>
      <RunCardView id={id} />
    </div>
  )
}

function SyncState({ status, reload }: { status: TrackerStatus | null; reload: () => void }) {
  const [asking, setAsking] = useState(false)
  if (!status) return null
  const copying = status.head > 0 && status.cursor < status.head
  const text = status.error
    ? `Showing the local copy; the last sync failed: ${status.error}`
    : copying
      ? `Copying the tracker: ${Math.round((status.cursor / status.head) * 100)}%`
      : status.syncedAt
        ? `${status.runs} runs · synced ${ago(status.syncedAt)} ago`
        : 'Not synced yet'
  return (
    <>
      <span className={`tk-sync muted${status.error ? ' is-error' : ''}`} title={`${text}\n${status.points.toLocaleString()} points in the local copy · seq ${status.cursor} of ${status.head} · ${status.url}${status.tunnel ? ` through the ssh tunnel to ${status.tunnel}` : ''}`}>
        {text}
      </span>
      <button
        type="button"
        className="btn btn-secondary btn-sm no-drag"
        data-action="tracker.sync"
        disabled={asking}
        title="Pull what changed in the tracker since the last sync"
        onClick={() => {
          setAsking(true)
          void window.neurath.call('tracker.sync').finally(() => {
            setAsking(false)
            reload()
          })
        }}
      >
        {asking ? 'Syncing…' : 'Sync now'}
      </button>
    </>
  )
}

function TrackList({ tree, selection, choose }: { tree: TrackerTree; selection: string; choose: (s: string) => void }) {
  const [query, setQuery] = usePersistentState<string>(TRACKER_QUERY_KEY, '')
  const [folded, setFolded] = usePersistentState<string[]>(TRACKER_FOLDED_KEY, [])
  const scroll = useScrollMemory('tracker.tracks')
  const q = query.trim().toLowerCase()
  const groups = tree.projects
    .map((p) => ({ p, tracks: p.tracks.filter((t) => !q || `${p.name} ${t.key} ${t.name} ${t.question ?? ''} ${t.experiments.map((e) => e.name).join(' ')}`.toLowerCase().includes(q)) }))
    .filter((g) => g.tracks.length)
  const flat = groups.flatMap((g) => (folded.includes(g.p.key) && !q ? [] : g.tracks))
  const move = (d: number | 'home' | 'end') => {
    if (!flat.length) return
    const i = flat.findIndex((t) => selectionOf(t) === selection)
    const j = d === 'home' ? 0 : d === 'end' ? flat.length - 1 : Math.max(0, Math.min(flat.length - 1, (i < 0 ? 0 : i) + d))
    choose(selectionOf(flat[j]))
  }
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') move(1)
    else if (e.key === 'ArrowUp') move(-1)
    else if (e.key === 'Home') move('home')
    else if (e.key === 'End') move('end')
    else return
    e.preventDefault()
  }
  useEffect(() => {
    scroll.ref.current?.querySelector(`[data-track="${CSS.escape(selection)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selection])
  return (
    <>
      <input className="input mlf-search tk-search" type="search" placeholder="Filter projects and tracks" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery('')} aria-label="Filter tracks" />
      {tree.treeError && <p className="runs-warn" title={tree.treeError}>Track names and answers didn’t load: {tree.treeError}</p>}
      <div ref={scroll.ref} onScroll={scroll.onScroll} className="runs-list tk-tracks" role="listbox" tabIndex={0} aria-label="Projects and tracks" onKeyDown={key}>
        {groups.length === 0 && <p className="cp-empty muted">No track matches; clear the filter with Escape.</p>}
        {groups.map(({ p, tracks }) => {
          const shut = folded.includes(p.key) && !q
          return (
            <Fragment key={p.key}>
              <button type="button" className="tk-project" aria-expanded={!shut} data-action="local" title={shut ? `Show ${p.name}’s tracks` : `Fold ${p.name} shut`} onClick={() => setFolded((f) => (f.includes(p.key) ? f.filter((x) => x !== p.key) : [...f, p.key]))}>
                <span className={`tk-fold${shut ? '' : ' is-open'}`} aria-hidden>
                  ▸
                </span>
                {p.name}
                <span className="runs-n">{tracks.reduce((n, t) => n + t.runs, 0)}</span>
              </button>
              {!shut &&
                tracks.map((t) => {
                  const s = selectionOf(t)
                  return (
                    <div key={s} data-track={s} role="option" aria-selected={s === selection} className={`runs-row tk-track${s === selection ? ' is-current' : ''}${t.runs ? '' : ' is-empty'}`} onClick={() => choose(s)} data-action="local" title={`${t.name}${t.question ? `\n${t.question}` : ''}\n${t.runs} runs${t.hidden ? ` (${t.hidden} hidden by default)` : ''}${t.experiments.length ? `\nExperiments: ${t.experiments.map((e) => `${e.id} ${e.name}`).join(', ')}` : ''}`}>
                      <span className="tk-track-name">{t.name}</span>
                      {t.status && <span className={`tk-chip is-${t.status}`}>{t.status}</span>}
                      <span className="runs-n tk-count">{t.runs - t.hidden}</span>
                    </div>
                  )
                })}
            </Fragment>
          )
        })}
      </div>
    </>
  )
}

function TrackHeader({ track }: { track: TrackerTrack }) {
  const r = track.record
  return (
    <header className="tk-head">
      <div>
        <h2 className="rc-title" title={track.name}>
          {track.name} {track.status && <span className={`tk-chip is-${track.status}`}>{track.status}</span>}
        </h2>
        {track.question && <p className="tk-question">{track.question}</p>}
        {track.answer && (
          <p className="tk-answer">
            <strong>{track.answer}</strong>{' '}
            {track.answerPost && (
              <button type="button" className="wr-link" data-action="ui.openNote" title={`Open the answer post ${track.answerPost} in Notes`} onClick={() => openPost(track.answerPost!)}>
                Read the answer
              </button>
            )}
          </p>
        )}
        <p className="rc-meta muted tk-record">
          {r && r.judged > 0 ? `Beats null ${r.beatsNull}/${r.judged}` : 'No judged predictions yet'}
          {r && r.missN > 0 ? ` · bad-side miss ${((r.missBad / r.missN) * 100).toFixed(0)}% (${r.missBad}/${r.missN})` : ''}
          {track.experiments.length > 0 && ` · ${track.experiments.map((e) => e.name).join(', ')}`}
        </p>
      </div>
    </header>
  )
}

type Sort = { column: string; desc: boolean }

function TrackPage({ track, selection }: { track: TrackerTrack; selection: string }) {
  const [chosen, setChosen] = usePersistentState<Record<string, string[]>>(TRACKER_COLUMNS_KEY, {})
  const runs = useTrackerRuns(selection, chosen[selection] ?? null)
  const [view, setView] = usePersistentState<'runs' | 'chart'>(TRACKER_VIEW_KEY, 'runs')
  const [showHidden, setShowHidden] = usePersistentState<boolean>(TRACKER_HIDDEN_KEY, false)
  const [picked, setPicked] = usePersistentState<string[]>(TRACKER_PICKED_KEY, [])
  const [query, setQuery] = usePersistentState<string>(TRACKER_RUN_QUERY_KEY, '')
  const data = runs.value
  const q = query.trim().toLowerCase()
  const rows = (data?.rows ?? []).filter((r) => (showHidden || !r.hidden) && (!q || `${r.name} ${r.id} ${r.status} ${r.kind ?? ''} ${r.labels.join(' ')} ${r.expName}`.toLowerCase().includes(q)))
  const pickedHere = (data?.rows ?? []).filter((r) => picked.includes(r.id))
  const togglePick = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  return (
    <div className="rc-detail tk-main">
      <TrackHeader track={track} />
      <div className="tk-bar">
        <span className="view-switch" role="tablist" aria-label="Runs view">
          <button type="button" role="tab" aria-selected={view === 'runs'} className={view === 'runs' ? 'is-on' : undefined} data-action="local" onClick={() => setView('runs')}>
            Runs
          </button>
          <button type="button" role="tab" aria-selected={view === 'chart'} className={view === 'chart' ? 'is-on' : undefined} data-action="local" title={pickedHere.length ? `Overlay the ${pickedHere.length} picked runs’ curves` : 'Tick runs in the table to compare their curves'} onClick={() => setView('chart')}>
            Chart{pickedHere.length ? ` (${pickedHere.length})` : ''}
          </button>
        </span>
        <input className="input input-sm mlf-search tk-run-search" type="search" placeholder="Filter runs by name, id, status, kind or label" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery('')} aria-label="Filter runs" />
        <label className="tk-toggle" title="Failed, empty, smoke and test runs, withdrawn rows and ledger mirrors are hidden unless this is on">
          <input type="checkbox" role="switch" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} />
          Show hidden{data ? ` (${data.hidden})` : ''}
        </label>
        {data && view === 'runs' && <ColumnPicker data={data} shown={data.shown} set={(cols) => setChosen((c) => ({ ...c, [selection]: cols }))} reset={() => setChosen((c) => { const { [selection]: _gone, ...rest } = c; return rest })} custom={!!chosen[selection]} />}
        {pickedHere.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" data-action="local" title="Untick every picked run in this track" onClick={() => setPicked((p) => p.filter((x) => !pickedHere.some((r) => r.id === x)))}>
            Clear picks
          </button>
        )}
      </div>
      {runs.error && <p className="runs-warn" title={runs.error}>{data ? 'Showing the last answer; the newest read failed: ' : 'Can’t read this track’s runs: '}{runs.error}</p>}
      {data && view === 'runs' && rows.some((r) => !r.cardOnly) && <TrackOverview selection={selection} rows={rows} picked={picked} togglePick={togglePick} />}
      {!data ? (
        runs.error ? null : <p className="cp-empty muted">Reading the local copy…</p>
      ) : view === 'chart' ? (
        <>
          {!pickedHere.length && rows.some((r) => !r.cardOnly) && <p className="muted small tk-auto-note">Showing the newest {Math.min(AUTO_CHART, rows.filter((r) => !r.cardOnly).length)} runs. Tick runs in the Runs table to choose which to compare.</p>}
          <CompareChart rows={pickedHere.length ? pickedHere : rows.filter((r) => !r.cardOnly).slice(0, AUTO_CHART)} data={data} />
        </>
      ) : rows.length ? (
        <RunTable rows={rows} data={data} picked={picked} togglePick={togglePick} />
      ) : (
        <p className="cp-empty muted">{q ? 'No run matches the filter; clear it with Escape.' : data.rows.length ? `All ${data.rows.length} runs here are hidden by default (failed, empty, smoke, test, withdrawn or ledger mirrors). Turn on Show hidden to list them.` : 'This track has no runs yet. They appear here as soon as a project logs one.'}</p>
      )}
    </div>
  )
}

function ColumnPicker({ data, shown, set, reset, custom }: { data: TrackerRuns; shown: string[]; set: (c: string[]) => void; reset: () => void; custom: boolean }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: MouseEvent) => !box.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('mousedown', off)
    return () => window.removeEventListener('mousedown', off)
  }, [open])
  const all = data.columns.map((c) => `${c.kind === 'metric' ? 'm' : 'p'}:${c.key}`)
  const list = all.filter((c) => !q || c.toLowerCase().includes(q.toLowerCase())).slice(0, 300)
  const toggle = (c: string) => set(shown.includes(c) ? shown.filter((x) => x !== c) : [...shown, c])
  return (
    <span className="tk-cols">
      <button ref={button} type="button" className="btn btn-secondary btn-sm" aria-expanded={open} data-action="local" title="Choose which metric and param columns the table shows" onClick={() => setOpen((o) => !o)}>
        Columns ({shown.length})
      </button>
      {open && (
        <div ref={box} className="tk-cols-pop" role="dialog" aria-label="Choose columns" onKeyDown={(e) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus() } }}>
          <input autoFocus className="input input-sm mlf-search" type="search" data-action="local" placeholder={`Filter ${all.length} metrics and params`} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter columns" />
          <div className="tk-cols-list">
            {list.map((c) => {
              const meta = data.columns.find((x) => `${x.kind === 'metric' ? 'm' : 'p'}:${x.key}` === c)
              return (
                <label key={c} className="tk-cols-row" title={c.slice(2)}>
                  <input type="checkbox" checked={shown.includes(c)} onChange={() => toggle(c)} />
                  <span className="tk-cols-kind muted">{c.startsWith('m:') ? 'metric' : 'param'}</span>
                  <span className="tk-cols-name">{columnLabel(c)}</span>
                  <span className="muted tk-cols-n">{meta?.runs}</span>
                </label>
              )
            })}
            {!list.length && <p className="muted rc-none">No column matches.</p>}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!custom} title={custom ? 'Go back to the columns picked for this track automatically' : 'These are already the automatic columns'} onClick={reset}>
            Use the automatic columns
          </button>
        </div>
      )}
    </span>
  )
}

const sameAsId = (r: TrackerRunRow) => {
  const id = r.cardOnly ? r.id.slice(5) : r.id
  return !r.name || r.name === id || (r.name.length >= 8 && id.startsWith(r.name))
}

function cell(v: number | string | null | undefined): string {
  if (v === null || v === undefined) return ''
  return typeof v === 'number' ? num(v) : v
}

function RunTable({ rows, data, picked, togglePick }: { rows: TrackerRunRow[]; data: TrackerRuns; picked: string[]; togglePick: (id: string) => void }) {
  const [sort, setSort] = usePersistentState<Sort>(TRACKER_SORT_KEY, { column: 'start', desc: true })
  const [cursor, setCursor] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; run: TrackerRunRow } | null>(null)
  const scroll = useScrollMemory('tracker.table')
  const now = Date.now()
  const value = (r: TrackerRunRow, c: string): number | string | null => (c === 'name' ? r.name : c === 'status' ? r.status : c === 'start' ? r.start : c === 'post' ? r.post : (r.values[c] ?? null))
  const sorted = [...rows].sort((a, b) => {
    const x = value(a, sort.column)
    const y = value(b, sort.column)
    if (x === y) return 0
    if (x === null) return 1
    if (y === null) return -1
    const d = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })
    return sort.desc ? -d : d
  })
  const head = (c: string, label: string, title?: string) => (
    <th key={c} scope="col" aria-sort={sort.column === c ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button type="button" className="tk-th" title={title ?? `Sort by ${label}`} data-action="local" onClick={() => setSort((s) => ({ column: c, desc: s.column === c ? !s.desc : c !== 'name' }))}>
        <span className="tk-th-label">{label}</span>
        {sort.column === c && <span aria-hidden>{sort.desc ? '↓' : '↑'}</span>}
      </button>
    </th>
  )
  const key = (e: KeyboardEvent) => {
    const i = sorted.findIndex((r) => r.id === cursor)
    const go = (j: number) => {
      const r = sorted[Math.max(0, Math.min(sorted.length - 1, j))]
      if (!r) return
      setCursor(r.id)
      scroll.ref.current?.querySelector(`[data-run="${r.id}"]`)?.scrollIntoView({ block: 'nearest' })
    }
    if (e.key === 'ArrowDown') go(i + 1)
    else if (e.key === 'ArrowUp') go(i - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(sorted.length - 1)
    else if (e.key === 'Enter' && cursor) openTrackerRun(cursor)
    else if (e.key === ' ' && cursor) togglePick(cursor)
    else return
    e.preventDefault()
  }
  const items = (r: TrackerRunRow): MenuItem[] => [
    { label: 'Open', key: 'o', run: () => openTrackerRun(r.id) },
    { label: picked.includes(r.id) ? 'Untick for the chart' : 'Tick for the chart', key: 't', run: () => togglePick(r.id) },
    ...(r.post ? [{ label: 'Open Post', key: 'p', run: () => openPost(r.post!) }] : []),
    { label: 'Copy Run ID', key: 'c', run: () => navigator.clipboard.writeText(r.id) },
    { label: 'Copy Run Name', run: () => navigator.clipboard.writeText(r.name) }
  ]
  return (
    <div ref={scroll.ref} onScroll={scroll.onScroll} className="tk-table-wrap" tabIndex={0} role="grid" aria-label="Runs" aria-rowcount={sorted.length} onKeyDown={key}>
      <table className="tk-table">
        <thead>
          <tr>
            <th scope="col" className="tk-pick-col">
              <span className="sr-only">Picked for the chart</span>
            </th>
            {head('name', 'Name')}
            {head('status', 'Status')}
            {head('start', 'Age', 'Sort by when the run started')}
            {data.shown.map((c) => head(c, columnLabel(c), `${c.startsWith('m:') ? 'Latest value of metric' : 'Param'} ${columnLabel(c)}; click to sort`))}
            {head('post', 'Post')}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr
              key={r.id}
              data-run={r.id}
              aria-selected={r.id === cursor}
              className={`${r.id === cursor ? 'is-current' : ''}${picked.includes(r.id) ? ' is-picked' : ''}${r.hidden ? ' is-hidden' : ''}`}
              onClick={() => openTrackerRun(r.id)}
              onContextMenu={(e) => {
                e.preventDefault()
                setCursor(r.id)
                setMenu({ at: { x: e.clientX, y: e.clientY }, run: r })
              }}
              data-action="local"
            >
              <td className="tk-pick-col" onClick={(e) => e.stopPropagation()}>
                <input type="checkbox" checked={picked.includes(r.id)} disabled={r.cardOnly} title={r.cardOnly ? 'Only a platform card: no tracker curves to chart' : undefined} onChange={() => togglePick(r.id)} aria-label={`Tick ${r.name} for the chart`} />
              </td>
              <td className="tk-name" title={`${r.name}\n${r.id}${r.platformExp ? `\nplatform experiment ${r.platformExp}` : ''}${r.hidden ? `\nhidden by default: ${HIDDEN_LABEL[r.hidden]}` : ''}`}>
                <span className="rc-id">{r.cardOnly ? r.id.slice(5, 13) : r.id.slice(0, 8)}</span>
                {!sameAsId(r) && ` ${r.name}`}
                {r.cardOnly && <span className="tk-hidden-tag muted" title="This run has a platform card but logged nothing to the tracker">card only</span>}
                {r.hidden && <span className="tk-hidden-tag muted">{HIDDEN_LABEL[r.hidden]}</span>}
                {r.labels.map((l) => (
                  <span key={l} className="runs-n">
                    {l}
                  </span>
                ))}
              </td>
              <td>
                <span className={`rc-status is-${r.status.toLowerCase()}`}>{r.status.toLowerCase()}</span>
              </td>
              <td className="tk-num" title={when(r.start)}>
                {ago(r.start, now)}
              </td>
              {data.shown.map((c) => (
                <td key={c} className={c.startsWith('m:') ? 'tk-num' : 'tk-param'} title={`${columnLabel(c)}: ${cell(r.values[c]) || 'not logged'}`}>
                  {cell(r.values[c])}
                </td>
              ))}
              <td onClick={(e) => e.stopPropagation()}>
                {r.post ? (
                  <button type="button" className="wr-link tk-post" data-action="ui.openNote" title={`Open the post ${r.post} in Notes`} onClick={() => openPost(r.post!)}>
                    {r.post.split('/').pop()}
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ContextMenu at={menu?.at ?? null} items={menu ? items(menu.run) : []} onClose={() => setMenu(null)} label="Run menu" />
    </div>
  )
}

function CompareChart({ rows, data }: { rows: TrackerRunRow[]; data: TrackerRuns }) {
  const [query, setQuery] = usePersistentState<string>(TRACKER_CHART_QUERY_KEY, '')
  const [more, setMore] = useState(false)
  const metrics = data.columns.filter((c) => c.kind === 'metric').map((c) => c.key)
  const shownFirst = data.shown.filter((c) => c.startsWith('m:')).map(columnLabel)
  const ordered = [...shownFirst, ...metrics.filter((k) => !shownFirst.includes(k))]
  const q = query.trim().toLowerCase()
  const matching = ordered.filter((k) => !q || k.toLowerCase().includes(q))
  const keys = more ? matching.slice(0, 200) : matching.slice(0, CHARTS_SHOWN)
  const ids = rows.map((r) => r.id)
  const curves = useTrackerCurves(ids, keys)
  if (!rows.length) return <p className="cp-empty muted">Tick runs in the Runs table (or press Space on a row) to overlay their curves here.</p>
  return (
    <div className="tk-compare">
      <div className="tk-legend">
        {rows.map((r, i) => (
          <button key={r.id} type="button" className="tk-legend-item" data-action="local" title={`Open ${r.name}`} onClick={() => openTrackerRun(r.id)}>
            <span className="tk-swatch" style={{ background: colorOf(i) }} />
            {r.name}
          </button>
        ))}
        <input className="input input-sm mlf-search tk-chart-search" type="search" placeholder={`Filter ${metrics.length} metrics`} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery('')} aria-label="Filter metrics" />
      </div>
      {curves.error && <p className="runs-warn">Some curves didn’t load: {curves.error}</p>}
      <div className="tk-charts">
        {keys.map((k) => (
          <figure key={k} className="tk-chart">
            <figcaption className="tk-chart-head" title={k}>
              {k}
            </figcaption>
            <TrackerChart metric={k} series={rows.map((r, i): ChartSeries => ({ id: r.id, label: r.name, color: colorOf(i), step: curves.value?.[r.id]?.[k]?.step ?? [], value: curves.value?.[r.id]?.[k]?.value ?? [] }))} empty={curves.value ? `None of the picked runs logged ${k}.` : 'Reading the curves…'} />
          </figure>
        ))}
      </div>
      {!keys.length && <p className="cp-empty muted">No metric matches the filter; clear it with Escape.</p>}
      {!more && matching.length > keys.length && (
        <button type="button" className="btn btn-ghost btn-sm" data-action="local" onClick={() => setMore(true)}>
          Show all {matching.length} metrics
        </button>
      )}
    </div>
  )
}
