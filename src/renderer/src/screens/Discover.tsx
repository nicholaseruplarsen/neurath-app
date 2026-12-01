import { useState, type MouseEvent } from 'react'
import { ContextMenu } from '@/components/ContextMenu'
import { installTool, megabytes, useDiscover, useFetchableTools, type DiscoverView, type ToolState } from '@/data/discover'
import { ms, since } from '@/data/tools'
import type { MenuItem } from '@/data/menu'
import '@/styles/discover.css'

type Point = { x: number; y: number }

export function Discover({ embedded }: { embedded?: boolean } = {}) {
  const scan = useDiscover()
  const [rescanning, setRescanning] = useState(false)
  const view = scan.value?.view ?? null
  const rescan = () => {
    setRescanning(true)
    void scan.rescan().finally(() => setRescanning(false))
  }
  return (
    <div className={embedded ? 'discover is-pane' : 'screen discover'}>
      <header className="discover-head" data-pane-grip={embedded || undefined}>
        <div>
          <h1 className="discover-title">Chats on this machine</h1>
          <p className="discover-lead muted">{view ? lead(view) : scan.error ? 'The scan failed.' : 'Looking in each agent’s own session folders…'}</p>
        </div>
        <button type="button" className="btn btn-sm" data-action="discover.scan" onClick={rescan} disabled={rescanning || !view} title={!view ? 'Waiting for the first scan' : rescanning ? 'Scanning' : 'Look again now'}>
          {rescanning ? 'Scanning…' : 'Rescan'}
        </button>
      </header>
      {scan.value?.missing ? (
        <p className="discover-empty muted">The backend running this window predates chat discovery. It shows once the backend restarts.</p>
      ) : scan.error && !view ? (
        <p className="discover-empty muted">
          Can’t scan: {scan.error}{' '}
          <button type="button" className="btn btn-sm" onClick={() => void scan.reload()}>
            Retry
          </button>
        </p>
      ) : view ? (
        <Agents view={view} />
      ) : null}
      <Tools />
    </div>
  )
}

const lead = (v: DiscoverView) =>
  v.agents.length
    ? `${v.total.toLocaleString()} chats from ${v.agents.length} ${v.agents.length === 1 ? 'agent' : 'agents'}, found in ${ms(v.ms)}.`
    : 'No agent chats yet. Chats from Claude Code, Codex, Gemini CLI, Cursor, opencode and pi show here as soon as they exist.'

function Agents({ view }: { view: DiscoverView }) {
  const [menu, setMenu] = useState<{ at: Point; path: string } | null>(null)
  const open = (e: MouseEvent, path: string) => {
    e.preventDefault()
    setMenu({ at: { x: e.clientX, y: e.clientY }, path })
  }
  const items = (path: string): MenuItem[] => [{ label: 'Copy path', key: 'c', action: 'local', run: () => navigator.clipboard.writeText(path) }]
  return (
    <section className="discover-section" aria-label="Agents">
      {view.agents.map((a) => (
        <div key={a.agent} className="discover-agent">
          <div className="discover-agent-head">
            <span className="discover-agent-name">{a.label}</span>
            <span className="discover-num">{a.count.toLocaleString()}</span>
            <span className="discover-when muted" title={a.newest ? new Date(a.newest).toLocaleString() : 'No chats'}>
              {a.newest ? since(a.newest) : '·'}
            </span>
          </div>
          {a.stores.map((s) => (
            <div key={s.root} className="discover-store" data-action="local" onContextMenu={(e) => open(e, s.root)}>
              <span className="discover-path" title={s.root}>
                {s.root}
              </span>
              <span className={`discover-num muted${s.error ? ' is-bad' : ''}`} title={s.error ?? `${s.label}: ${s.count ?? 0} chats`}>
                {s.error ? 'unreadable' : (s.count ?? 0).toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      ))}
      {view.missing.length > 0 && (
        <p className="discover-missing muted" title={view.missing.map((m) => m.root).join('\n')}>
          Not on this machine: {[...new Set(view.missing.map((m) => m.label.replace(/ \(.*\)$/, '')))].filter((l) => !view.agents.some((a) => a.label === l)).join(', ') || 'none'}
        </p>
      )}
      <ContextMenu at={menu?.at ?? null} items={menu ? items(menu.path) : []} onClose={() => setMenu(null)} label="Store menu" />
    </section>
  )
}

function Tools() {
  const tools = useFetchableTools()
  if (!tools.value?.length) return null
  return (
    <section className="discover-section discover-tools" aria-label="Search tools">
      <h2 className="discover-sub">Search tools for your agents</h2>
      <p className="discover-lead muted">Installed on Neurath’s first start from their authors’ releases, checked against the published checksum. Where a tool has no build for this system, see its page.</p>
      {tools.value.map((t) => (
        <ToolRow key={t.name} tool={t} reload={tools.reload} />
      ))}
    </section>
  )
}

function ToolRow({ tool, reload }: { tool: ToolState; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fetchIt = () => {
    setBusy(true)
    setError(null)
    installTool(tool.name)
      .then(() => reload())
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false))
  }
  return (
    <div className="discover-tool">
      <div className="discover-tool-text">
        <span className="discover-agent-name">
          {tool.name} <span className="muted">{tool.version}</span>
        </span>
        <span className="muted discover-tool-about" title={`${tool.about} ${tool.home} (${tool.license})`}>
          {tool.about}
        </span>
        {error && <span className="discover-error">{error}</span>}
      </div>
      {tool.path ? (
        <span className="discover-path muted" title={tool.path}>
          {tool.path}
        </span>
      ) : (
        <button type="button" className="btn btn-sm" onClick={fetchIt} disabled={busy || Boolean(tool.unavailable)} title={tool.unavailable ?? `Download ${tool.name} ${tool.version} from ${tool.home} into ~/.local/bin`}>
          {busy ? 'Downloading…' : error ? 'Retry' : tool.unavailable ? 'Not for this system' : `Get it (${megabytes(tool.bytes)})`}
        </button>
      )}
    </div>
  )
}
