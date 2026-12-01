import { useState, type CSSProperties, useEffect } from 'react'
import { Icon } from '@/components/icons'
import { Avatar, Button, Chip, Ledger, Mono } from '@/components/ui'
import { assignments, changeRequests, layers } from '@/data/fixtures'
import { CI_STATE, PR_STATE, useAgents, type AgentWork } from '@/data/agents'
import { providerLabel, relativeTime, sessionHash } from '@/data/sessions'

const CR_STATE = {
  preview: { label: 'Preview ready', tone: 'clay' as const },
  ci: { label: 'CI running', tone: 'info' as const },
  merged: { label: 'Merged', tone: 'success' as const }
}

const SWATCHES = [
  { token: 'surface', value: '#ffffff' },
  { token: 'border', value: '#e6e3d9' },
  { token: 'clay', value: '#c96442' },
  { token: 'text', value: '#1f1e1d' }
]

export function HarnessEditor({ live }: { live: boolean }) {
  const [padding, setPadding] = useState(14)
  const [radius, setRadius] = useState(10)
  const [gap, setGap] = useState(12)
  const a = assignments[0]
  const previewVars = { '--pv-pad': `${padding}px`, '--pv-radius': `${radius}px`, '--pv-gap': `${gap}px` } as CSSProperties

  return (
    <div className="screen screen-harness">
      <header className="hx-bar drag">
        <span className="hx-title">Harness</span>
        <span className="muted small">editing the running app · changes hot-reload without losing drafts or agents</span>
        <span className="conv-head-spacer" />
        <Metric label="frame" value="6.1 ms" ok />
        <Metric label="fps" value="120" ok />
        <Metric label="HMR" value="38 ms" ok />
        <Metric label="bundle" value="412 / 600 kB" ok />
      </header>

      <div className="hx-body">
        <div className="hx-layers">
          <div className="hx-panel-title">Layers</div>
          {layers.map((l) => (
            <div key={l.name} className={`hx-layer${l.selected ? ' is-selected' : ''}`} style={{ paddingLeft: 12 + l.depth * 14 }}>
              <Icon name="harness" size={12} />
              {l.name}
            </div>
          ))}
          <div className="hx-source">
            <div className="hx-panel-title">Source</div>
            <Mono>components/AssignmentCard.tsx:14</Mono>
          </div>
        </div>

        <div className="hx-center">
          <div className="hx-canvas">
            <div className="hx-preview" style={previewVars}>
              <div className="hx-preview-label">Overview › Who is doing what</div>
              <div className="hx-selected">
                <span className="hx-selected-tag">AssignmentCard</span>
                <div className="pv-card">
                  <Avatar who="codex" size={28} />
                  <div className="pv-body">
                    <div className="assignment-top">
                      <span className="assignment-title">{a.title}</span>
                      <Chip tone="info" dot>
                        {a.statusLabel}
                      </Chip>
                    </div>
                    <div className="assignment-meta">
                      <span className="handoff-pair">
                        Claude <Icon name="arrowRight" size={12} /> Codex
                      </span>
                      <Mono>{a.id}</Mono>
                    </div>
                    <Ledger ledger={a.ledger} />
                  </div>
                </div>
              </div>
              <div className="pv-card pv-ghost">
                <Avatar who="codex" size={28} />
                <div className="pv-body">
                  <div className="assignment-top">
                    <span className="assignment-title">{assignments[1].title}</span>
                    <Chip tone="warning" dot>
                      Delivery unconfirmed
                    </Chip>
                  </div>
                  <Ledger ledger={assignments[1].ledger} />
                </div>
              </div>
            </div>
          </div>

          <div className="hx-ask">
            <div className="hx-ask-input">
              <Icon name="sparkle" size={15} />
              <span className="hx-ask-placeholder">Ask an agent to change AssignmentCard…</span>
              <Button small variant="primary">
                <Icon name="send" size={13} /> Send
              </Button>
            </div>
            <div className="muted small">Files a scoped issue on this component and starts a worker in its own worktree. You preview the result before it merges.</div>
          </div>

          {live ? (
            <AgentsPanel />
          ) : (
            <div className="hx-crs">
              <div className="hx-panel-title">Change requests</div>
              {changeRequests.map((c) => (
                <div key={c.id} className="hx-cr">
                  <Mono>{c.id}</Mono>
                  <span className="hx-cr-title">{c.title}</span>
                  <span className="muted small">
                    {c.agent} · {c.diff}
                  </span>
                  <Chip tone={CR_STATE[c.state].tone}>{CR_STATE[c.state].label}</Chip>
                  {c.state === 'preview' && <Button small>Compare</Button>}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="hx-inspector">
          <div className="hx-panel-title">AssignmentCard</div>
          <Field label="Variant">
            <span className="hx-seg">
              <span className="is-on">Default</span>
              <span>Compact</span>
            </span>
          </Field>
          <Slider label="Padding" value={padding} min={8} max={24} onChange={setPadding} />
          <Slider label="Gap" value={gap} min={4} max={24} onChange={setGap} />
          <Slider label="Radius" value={radius} min={0} max={20} onChange={setRadius} />
          <Field label="Title type">
            <span className="hx-val">Inter 14 / 500</span>
          </Field>
          <Field label="Meta type">
            <span className="hx-val">Geist Mono 12</span>
          </Field>
          <div className="hx-panel-title">Color tokens</div>
          {SWATCHES.map((s) => (
            <div key={s.token} className="hx-swatch">
              <i style={{ background: s.value }} />
              <span>{s.token}</span>
              <Mono>{s.value}</Mono>
            </div>
          ))}
          <div className="hx-panel-title">Animation</div>
          <Field label="Enter">
            <span className="hx-val">fade + rise 4px · 160 ms</span>
          </Field>
          <Field label="Easing">
            <span className="hx-val">cubic-bezier(.2,.8,.2,1)</span>
          </Field>
          <div className="muted small hx-inspector-foot">Writes to tokens.json; transform and opacity only.</div>
        </div>
      </div>
    </div>
  )
}

function Metric({ label, value, ok }: { label: string; value: string; ok?: boolean }) {
  return (
    <span className={`hx-metric${ok ? ' is-ok' : ''}`}>
      <span className="muted">{label}</span> {value}
    </span>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="hx-field">
      <span className="hx-field-label">{label}</span>
      {children}
    </div>
  )
}

function Slider({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <div className="hx-field">
      <span className="hx-field-label">{label}</span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="hx-val hx-num">{value}</span>
    </div>
  )
}

const AGENT_NAME = { claude: 'Claude', codex: 'Codex', person: 'Person' } as const

export function AgentsPanel({ onLoaded }: { onLoaded?: (loaded: boolean) => void } = {}) {
  const { result, refresh, refreshing } = useAgents()
  const gh = result?.github
  useEffect(() => onLoaded?.(result !== null), [result !== null])
  return (
    <div className="hx-crs hx-agents" data-source="github">
      <div className="hx-agents-head">
        <div className="hx-panel-title">Agents working on Neurath</div>
        <div className="hx-agents-meta">
          {gh && (
            <span className={`muted small hx-agents-src${gh.ok ? '' : ' is-error'}`}>
              {gh.ok ? `Live from GitHub · ${gh.repo} · ${relativeTime(gh.fetchedAt)}` : `GitHub unavailable · ${gh.repo}`}
            </span>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm hx-agents-refresh"
            onClick={refresh}
            disabled={refreshing || result === null}
            title={refreshing || result === null ? 'Loading from GitHub' : 'Check GitHub now instead of waiting for the next update'}
          >
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>
      {gh && !gh.ok && (
        <div className="hx-agents-error small">
          Pull requests can’t be read: {gh.error}. Local sessions are still shown.
        </div>
      )}
      {result === null && <div className="hx-agents-empty muted small">Loading…</div>}
      {result && result.items.length === 0 && <div className="hx-agents-empty muted small">No agent is working on Neurath right now.</div>}
      {result?.items.map((w) => <AgentRow key={w.key} work={w} />)}
    </div>
  )
}

function AgentRow({ work: w }: { work: AgentWork }) {
  const pr = w.pr
  const working = w.sessions.some((s) => Date.now() - Date.parse(s.updatedAt) < 10 * 60_000)
  return (
    <div className="hx-agent" data-key={w.key}>
      <Avatar who={w.agent === 'person' ? 'owner' : w.agent} size={22} />
      <div className="hx-agent-body">
        <span className="hx-cr-title">{w.title}</span>
        <span className="hx-agent-meta muted small">
          {w.agent === 'person' ? (pr?.author ?? 'Person') : AGENT_NAME[w.agent]}
          {w.where && ` · ${w.where === 'cloud' ? 'cloud' : 'this Mac'}`}
          {w.branch && (
            <>
              {' · '}
              <Mono>{w.branch}</Mono>
            </>
          )}
          {' · '}
          {relativeTime(w.updatedAt)}
        </span>
        <span className="hx-agent-links">
          {pr && (
            <a href={pr.url} target="_blank" rel="noreferrer">
              PR #{pr.number}
            </a>
          )}
          {w.sessions.map((s) => (
            <a key={s.id} href={sessionHash(s)} title={s.title}>
              {providerLabel(s.provider)} session
            </a>
          ))}
          {pr?.sessionUrl && (
            <a href={pr.sessionUrl} target="_blank" rel="noreferrer">
              Conversation
            </a>
          )}
          {pr?.threadUrl && (
            <a href={pr.threadUrl} target="_blank" rel="noreferrer">
              Thread
            </a>
          )}
        </span>
      </div>
      <span className="hx-agent-chips">
        {working && (
          <Chip tone="info" dot>
            Working
          </Chip>
        )}
        {pr && (
          <span className="muted small hx-agent-diff">
            <span className="hx-add">+{pr.additions}</span> <span className="hx-del">-{pr.deletions}</span>
          </span>
        )}
        {pr && pr.ci !== 'none' && pr.state !== 'merged' && pr.state !== 'closed' && <Chip tone={CI_STATE[pr.ci].tone}>{CI_STATE[pr.ci].label}</Chip>}
        {pr ? <Chip tone={PR_STATE[pr.state].tone}>{PR_STATE[pr.state].label}</Chip> : <Chip>No PR yet</Chip>}
      </span>
    </div>
  )
}
