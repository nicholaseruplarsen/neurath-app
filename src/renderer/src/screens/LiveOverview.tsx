import { useState } from 'react'
import { AgentGraph } from '@/components/AgentGraph'
import { useOverviewMeta } from '@/data/overview'
import { LoopCards } from '@/components/LoopCards'
import { Avatar, Card, Chip } from '@/components/ui'
import { openSession } from '@/data/chat-open'
import { recentlyUpdated, providerLabel, relativeTime, sessionHash, tildePath, useActivity, type Orchestration, type SessionSummary } from '@/data/sessions'

export function LiveOverview() {
  const { activity } = useActivity()
  const [query, setQuery] = useState('')
  const matches = (g: Orchestration) => [g.lead, ...g.workers.map(w => w.worker)].some(s => `${s.title} ${s.cwd} ${s.branch}`.toLowerCase().includes(query.toLowerCase()))
  const inProgress = activity?.inProgress ?? []
  const recent = activity?.recent ?? []
  const driven = inProgress.reduce((n, g) => n + g.workers.length, 0)

  return (
    <div className="screen screen-overview screen-live-overview">
      <header className="page-head drag">
        <div className="page-kicker">
          <span>Read from this Mac's Claude Code and Codex logs · refreshes every few seconds</span>
        </div>
        <h1 className="page-title">Overview</h1>
        <a className="btn btn-secondary btn-sm no-drag lo-graph-link" href="#/agents" title="Every chat at work now as a live agent graph">
          Live agent graph
        </a>
        <p className="page-sub">
          {activity === null
            ? 'Reading sessions…'
            : `${count(inProgress.length + driven, 'chat')} updated in the last hour${driven ? `, ${count(driven, 'Codex session')} driven by Claude` : ''}`}
        </p>
      </header>

      <div className="live-overview">
        <input className="input lo-search" aria-label="Filter chats" placeholder="Filter chats by title, folder or branch…" value={query} onChange={e => setQuery(e.target.value)} />
        {query && !inProgress.some(matches) && !recent.some(matches) && <p>No chats match this filter.</p>}

        <Card title="Recently updated" aside={<span className="muted small">Logs written within the last hour</span>}>
          {activity !== null && inProgress.length === 0 && <p className="lo-empty muted">No session logs were written in the last hour.</p>}
          <div className="lo-groups lo-card-grid">
            {inProgress.filter(matches).map((g) => (
              <Group key={`${g.lead.provider}:${g.lead.id}`} group={g} />
            ))}
          </div>
        </Card>

        <LoopCards />
        <Card title="Earlier today" aside={<span className="muted small">Last 24 hours</span>}>
          {activity !== null && recent.length === 0 && <p className="lo-empty muted">No other chats in the last 24 hours.</p>}
          <div className="lo-groups lo-groups-compact">
            {recent.filter(matches).map((g) => (
              <Group key={`${g.lead.provider}:${g.lead.id}`} group={g} compact />
            ))}
          </div>
        </Card>
      </div>
    </div>
  )
}

function Group({ group, compact }: { group: Orchestration; compact?: boolean }) {
  const { lead, workers } = group
  const [expanded, setExpanded] = useState(true)
  return (
    <section className={`lo-group${workers.length ? ' lo-group-lead' : ''}${compact ? ' is-compact' : ''}`} data-session-id={lead.id}>
      <Row session={lead} compact={compact} badge={workers.length ? `Drives ${count(workers.length, 'Codex session')}` : undefined} />
      {!compact && <SessionDetails session={lead} />}
      {!compact && lead.provider === 'claude-code' && <>
        <button className="btn btn-ghost btn-sm lo-expand" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Hide' : 'Show'} agent graph</button>
        {expanded && <AgentGraph pollMs={5000} provider={lead.provider} id={lead.id} peek={false} onOpenRoot={() => openSession(lead)} />}
      </>}
      {workers.map((w) => (
        <div key={w.worker.id} className="lo-worker" data-session-id={w.worker.id}>
          <Row session={w.worker} compact={compact} />
          {!compact && <SessionDetails session={w.worker} />}
          {!compact && <p className="lo-evidence">{w.evidence}</p>}
        </div>
      ))}
    </section>
  )
}

function Row({ session, compact, badge }: { session: SessionSummary; compact?: boolean; badge?: string }) {
  const live = recentlyUpdated(session)
  return (
    <a className={`lo-row${live ? ' is-live' : ''}`} href={sessionHash(session)}>
      <Avatar who={session.provider === 'codex' ? 'codex' : 'claude'} size={compact ? 20 : 26} />
      <span className="lo-main">
        <span className="lo-title">{session.title}</span>
        {!compact && (
          <span className="lo-meta">
            {providerLabel(session.provider)} · {tildePath(session.cwd)}
          </span>
        )}
      </span>
      {badge && <Chip tone="clay">{badge}</Chip>}
      <span className={`lo-state${live ? ' is-live' : ''}`}>
        {live && <span className="live-dot is-live" />}
        {live ? 'Recently active' : relativeTime(session.updatedAt)}
      </span>
    </a>
  )
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}

function SessionDetails({ session }: { session: SessionSummary }) {
  const { value: meta, error } = useOverviewMeta(session)
  const percent = meta?.used != null && meta.window ? Math.round(meta.used / meta.window * 100) : null
  return <div className="lo-details">
    <div className="lo-context"><span>Context</span><strong>{meta?.used != null ? `${percent === null ? '' : `${percent}% · `}${meta.used.toLocaleString()} tokens` : error ? 'Unavailable' : meta ? 'Not reported' : 'Reading…'}</strong></div>
    {percent !== null && <progress aria-label={`${session.title} context usage`} max={100} value={Math.min(percent, 100)} />}
    {meta?.used != null && !meta.window && <span className="muted small">Context limit not reported</span>}
    <div className="lo-branch" title={meta?.branch ?? session.branch ?? ''}>Branch · <code>{meta?.branch ?? session.branch ?? 'Not recorded'}</code></div>
    <div className="lo-pulls">{meta?.prs.length ? meta.prs.map(pr => <a key={pr.url} href={pr.url} target="_blank" rel="noreferrer">PR #{pr.number} · {pr.state.toLowerCase()}</a>) : <span className="muted small">{meta ? meta.prError ?? 'No PR found for this branch' : error ? 'PR lookup unavailable' : 'Checking PR…'}</span>}</div>
  </div>
}
