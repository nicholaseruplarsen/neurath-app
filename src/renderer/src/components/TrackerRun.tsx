import { useEffect, useState } from 'react'
import { RunDashboard } from '@/components/RunDashboard'
import { CardArtifacts, CardConfig, CardOverview, GateBadge } from '@/components/RunCardView'
import { duration, useCard, when } from '@/data/platform'
import { HIDDEN_LABEL, openPost, useRunPosts, useTrackerRun } from '@/data/tracker'
import { findingDate, useKbIndex } from '@/data/notes'
import { FindingBadge } from '@/components/FindingBadge'
import type { KbPostInfo } from '../../../shared/kb'

function CitedBy({ id, tagged }: { id: string; tagged: string | null }) {
  const posts = useRunPosts(id)
  const index = useKbIndex()
  const info = new Map((index.value?.posts ?? []).map((p) => [p.id, p]))
  const all = (posts.value ?? []).filter((p) => p.id !== tagged)
  const findings = all.map((p) => info.get(p.id)).filter((p): p is KbPostInfo => p?.kind === 'finding').sort((a, b) => (findingDate(b) ?? '').localeCompare(findingDate(a) ?? ''))
  const list = all.filter((p) => info.get(p.id)?.kind !== 'finding')
  if (!all.length) return posts.error ? <p className="runs-warn">Posts citing this run didn’t load: {posts.error}</p> : null
  return (
    <>
      {findings.length > 0 && (
        <div className="tk-findings">
          <span className="muted">Findings citing this run</span>
          {findings.map((p) => (
            <button key={p.id} type="button" className="tk-finding" data-action="ui.openNote" title={`Open ${p.id} in Notes`} onClick={() => openPost(p.id)}>
              <span className="tk-finding-title">{p.title}</span>
              <FindingBadge p={p} />
            </button>
          ))}
        </div>
      )}
      {list.length > 0 && (
        <p className="tk-posts">
          <span className="muted">Cited in</span>
          {list.map((p) => (
            <button key={p.id} type="button" className="wr-link" data-action="ui.openNote" title={`Open ${p.id} in Notes`} onClick={() => openPost(p.id)}>
              {p.title}
            </button>
          ))}
        </p>
      )}
    </>
  )
}
import type { TrackerRun } from '../../../shared/tracker'


export function RunPage({ id, back, close, onTrack }: { id: string; back: string; close: () => void; onTrack: (selection: string) => void }) {
  const run = useTrackerRun(id)
  const r = run.value
  useEffect(() => {
    if (r?.track) onTrack(`${r.track.project}/${r.track.key}`)
  }, [r?.track?.project, r?.track?.key])
  useEffect(() => {
    const esc = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && !(e.target as HTMLElement)?.closest('input, textarea, [role="dialog"], [role="menu"]') && close()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [])
  return (
    <div className="rc-detail tk-main">
      <button type="button" className="btn btn-ghost btn-sm tk-back" data-action="local" title="Back to the runs table (Escape)" onClick={close}>
        ← {back}
      </button>
      {r ? (
        <RunBody r={r} reload={() => void run.reload()} />
      ) : (
        <p className={run.error ? 'cp-error' : 'cp-empty muted'} role={run.error ? 'alert' : 'status'}>
          {run.error ? (
            <>
              Can’t read run {id}: {run.error}{' '}
              <button type="button" className="wr-link" onClick={() => void run.reload()}>
                Try again
              </button>
            </>
          ) : (
            `Fetching run ${id.slice(0, 8)} from the tracker…`
          )}
        </p>
      )}
    </div>
  )
}

function Labels({ r, reload }: { r: TrackerRun; reload: () => void }) {
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (label: string, on: boolean) => {
    setBusy(true)
    setError(null)
    window.neurath
      .call('tracker.label', r.id, label, on)
      .then(() => {
        if (on) setDraft('')
        reload()
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false))
  }
  return (
    <p className="mlf-labels tk-labels">
      {r.labels.map((l) => (
        <span key={l} className="runs-n tk-label">
          {l}
          <button type="button" className="tk-label-x" disabled={busy} title={`Remove the label ${l}`} aria-label={`Remove the label ${l}`} onClick={() => set(l, false)}>
            ×
          </button>
        </span>
      ))}
      <input
        className="input tk-label-input"
        data-action="tracker.label"
        placeholder="Add a label"
        value={draft}
        disabled={busy}
        maxLength={60}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && draft.trim()) set(draft.trim(), true)
          if (e.key === 'Escape') setDraft('')
        }}
        aria-label="Add a label to this run, then press Enter"
      />
      {error && <span className="cp-error">Label not saved: {error}</span>}
    </p>
  )
}

const LABEL_TAGS: [string, string][] = [
  ['rs.kind', 'kind'],
  ['rs.project', 'project'],
  ['rs.machine', 'machine'],
  ['rs.ticket', 'ticket'],
  ['rs.experiment', 'platform experiment']
]

function RunBody({ r, reload }: { r: TrackerRun; reload: () => void }) {
  const t = r.tags
  const tagged = LABEL_TAGS.filter(([k]) => t[k])
  const card = useCard(t['rs.run_id'] && !t['rs.run_id'].startsWith('ledger-') ? t['rs.run_id'] : '')
  const c = card.value
  return (
    <>
      <header className="rc-head">
        <div className="rc-head-main">
          <h2 className="rc-title" title={r.name}>
            <span className="rc-id">{r.id.slice(0, 8)}</span> {r.name}
          </h2>
          <p className="rc-meta muted">
            {r.expName} · <span className={`rc-status is-${r.status.toLowerCase()}`}>{r.status.toLowerCase()}</span> · started {when(r.start)} · {duration(r.start, r.end)}
            {r.hidden ? ` · hidden by default (${HIDDEN_LABEL[r.hidden]})` : ''}
          </p>
          {tagged.length > 0 && (
            <p className="mlf-labels">
              {tagged.map(([k, name]) => (
                <span key={k} className="runs-n" title={`${k} = ${t[k]}`}>
                  {name} {t[k]}
                </span>
              ))}
            </p>
          )}
          <Labels r={r} reload={reload} />
        </div>
        {c && (
          <div className="rc-gates">
            <GateBadge name="A" gate={c.gates?.a} />
            <GateBadge name="B" gate={c.gates?.b} />
          </div>
        )}
      </header>
      <div className="rc-links">
        {r.commitUrl ? (
          <a href={r.commitUrl} target="_blank" rel="noreferrer" title={r.commitUrl}>
            Commit {r.commit ? r.commit.slice(0, 7) : ''} ↗
          </a>
        ) : (
          <span className="muted" title="The run has no rs.commit_url tag">
            {r.commit ? `commit ${r.commit.slice(0, 7)}` : 'No commit tag'}
          </span>
        )}
        {r.post ? (
          <button type="button" className="wr-link" data-action="ui.openNote" title={`Open the post ${r.post} in Notes`} onClick={() => openPost(r.post!)}>
            Post {r.post}
          </button>
        ) : (
          <span className="muted" title="The run has no post_url tag">
            No post
          </span>
        )}
        <span className="muted rc-sha" title={r.id}>
          run {r.id}
        </span>
      </div>
      <CitedBy id={r.id} tagged={r.post} />
      {t['rs.warnings'] && (
        <p className="runs-warn" title="Set by rsrun's ingest guard (tag rs.warnings) when the run finished">
          Ingest warning: {t['rs.warnings']}
        </p>
      )}
      <RunDashboard run={r} trackerId={r.id} onReload={reload} extra={c ? { overview: <CardOverview c={c} />, config: <CardConfig c={c} />, logs: c.log_tail ? <pre className="rc-log">{c.log_tail}</pre> : undefined, checkpoints: c.artifacts?.length ? <CardArtifacts c={c} /> : undefined } : undefined} />
    </>
  )
}
