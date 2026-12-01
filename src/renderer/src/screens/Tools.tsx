import { chatOpenProps } from '@/data/chat-open'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react'
import { ContextMenu } from '@/components/ContextMenu'
import { PaneResizer } from '@/components/PaneResizer'
import { usePersistentState } from '@/data/persist'
import { useScrollMemory } from '@/data/scroll'
import { openAgent } from '@/data/home'
import type { MenuItem } from '@/data/menu'
import { TOOLS_LIST_WIDTH_KEY, TOOLS_OPEN_KEY, TOOLS_SORT_KEY, failRate, ms, since, sortTools, useToolCalls, useTools, type ToolRow, type ToolSort, type ToolsView } from '@/data/tools'
import { KIND_LABEL, TOOL_SORTS, type AgentUse } from '../../../shared/tool-stats'
import '@/styles/tools.css'

const SORT_LABEL: Record<ToolSort, { label: string; about: string }> = {
  calls: { label: 'Calls', about: 'Most calls first' },
  failures: { label: 'Failures', about: 'Highest failure rate first' },
  slowness: { label: 'Slowness', about: 'Slowest worst case (p95) first' }
}

const pctText = (r: number) => (r === 0 ? '0%' : r < 0.001 ? '<0.1%' : `${(r * 100).toFixed(r < 0.1 ? 1 : 0)}%`)

export function Tools() {
  const tools = useTools()
  const [open, setOpen] = usePersistentState<string | null>(TOOLS_OPEN_KEY, null)
  const [sort, setSort] = usePersistentState<ToolSort>(TOOLS_SORT_KEY, 'calls')
  const [listW, setListW] = usePersistentState<number | null>(TOOLS_LIST_WIDTH_KEY, null)
  const view = tools.value?.view ?? null
  const rows = useMemo(() => (view ? sortTools(view.tools, TOOL_SORTS.includes(sort) ? sort : 'calls') : []), [view, sort])
  const current = rows.find((r) => r.name === open) ?? rows[0] ?? null

  if (tools.value?.missing) return <ToolsShell><p className="tools-empty muted">The backend running this window predates the Tools screen. It shows once the backend restarts on dev.</p></ToolsShell>
  if (!view)
    return (
      <ToolsShell>
        <p className="tools-empty muted">
          {tools.error ? <>Can’t read the tool calls: {tools.error} <button type="button" className="btn btn-sm" onClick={() => void tools.reload()}>Retry</button></> : 'Reading the transcripts…'}
        </p>
      </ToolsShell>
    )
  return (
    <div className="screen tools" style={{ '--tools-list': listW ? `${listW}px` : undefined } as CSSProperties}>
      <aside className="tools-side">
        <header className="tools-head">
          <h1 className="tools-title">Tools</h1>
          <SortControl sort={sort} setSort={setSort} />
        </header>
        <Hosts view={view} />
        <ToolList rows={rows} current={current?.name ?? null} open={setOpen} sort={sort} />
        <PaneResizer setWidth={setListW} label="Resize the tool list" flip min={360} keep={420} />
      </aside>
      {current ? <ToolEntry key={current.name} tool={current} /> : <p className="tools-empty muted">No Neurath tools are defined.</p>}
    </div>
  )
}

function ToolsShell({ children }: { children: React.ReactNode }) {
  return <div className="screen tools is-message">{children}</div>
}

function SortControl({ sort, setSort }: { sort: ToolSort; setSort: (s: ToolSort) => void }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({})
  const key = (e: KeyboardEvent) => {
    const i = TOOL_SORTS.indexOf(sort)
    const next = e.key === 'ArrowRight' ? TOOL_SORTS[(i + 1) % TOOL_SORTS.length] : e.key === 'ArrowLeft' ? TOOL_SORTS[(i + TOOL_SORTS.length - 1) % TOOL_SORTS.length] : null
    if (!next) return
    e.preventDefault()
    setSort(next)
    refs.current[next]?.focus()
  }
  return (
    <div className="seg" role="radiogroup" aria-label="Sort by" onKeyDown={key}>
      {TOOL_SORTS.map((s) => (
        <button key={s} ref={(el) => void (refs.current[s] = el)} type="button" role="radio" aria-checked={s === sort} tabIndex={s === sort ? 0 : -1} className={s === sort ? 'is-on' : undefined} onClick={() => setSort(s)} title={SORT_LABEL[s].about}>
          {SORT_LABEL[s].label}
        </button>
      ))}
    </div>
  )
}

function Hosts({ view }: { view: ToolsView }) {
  return (
    <p className="tools-hosts muted">
      {view.reading ? <>Reading transcripts: {view.reading.done} of {view.reading.total} · </> : null}
      {view.hosts.map((h, i) => (
        <span key={h.name} className={h.error ? 'tools-host-error' : undefined} title={h.error ? `${h.name}: ${h.error}` : `${h.files} transcripts read on ${h.name}`}>
          {i > 0 && ' · '}
          {h.name}: {h.error ? `not counted (${h.error})` : `${h.calls.toLocaleString()} calls`}
        </span>
      ))}
    </p>
  )
}

function ToolList({ rows, current, open, sort }: { rows: ToolRow[]; current: string | null; open: (name: string) => void; sort: ToolSort }) {
  const scroll = useScrollMemory('tools.list')
  const listRef = scroll.ref
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; name: string } | null>(null)
  useEffect(() => {
    if (current) listRef.current?.querySelector(`#trow-${CSS.escape(current)}`)?.scrollIntoView({ block: 'nearest' })
  }, [current])
  const move = (i: number) => {
    const r = rows[Math.max(0, Math.min(rows.length - 1, i))]
    if (r) open(r.name)
  }
  const key = (e: KeyboardEvent) => {
    const i = rows.findIndex((r) => r.name === current)
    if (e.key === 'ArrowDown') move(i + 1)
    else if (e.key === 'ArrowUp') move(i - 1)
    else if (e.key === 'Home') move(0)
    else if (e.key === 'End') move(rows.length - 1)
    else return
    e.preventDefault()
  }
  const items = (name: string): MenuItem[] => [
    { label: 'Open', key: 'o', run: () => open(name) },
    { label: 'Copy Name', key: 'c', run: () => navigator.clipboard.writeText(name) },
    { label: 'Copy Full Name', run: () => navigator.clipboard.writeText(`mcp__neurath__${name}`) }
  ]
  const onMenu = (e: MouseEvent, name: string) => {
    e.preventDefault()
    open(name)
    setMenu({ at: { x: e.clientX, y: e.clientY }, name })
  }
  const max = Math.max(1, ...rows.map((r) => r.total))
  return (
    <>
      <div className="tools-cols muted" aria-hidden>
        <span>Tool</span>
        <span>Today</span>
        <span>Week</span>
        <span>Total</span>
        <span>Fail</span>
        <span>p50 / p95</span>
      </div>
      <div ref={listRef} onScroll={scroll.onScroll} className="tools-list" role="listbox" tabIndex={0} aria-label="Neurath tools" aria-activedescendant={current ? `trow-${current}` : undefined} onKeyDown={key}>
        {rows.map((r) => {
          const rate = failRate(r)
          return (
            <div key={r.name} id={`trow-${r.name}`} role="option" aria-selected={r.name === current} className={`tools-row${r.name === current ? ' is-current' : ''}${r.kinds.length ? '' : ' is-gone'}`} onClick={() => open(r.name)} onContextMenu={(e) => onMenu(e, r.name)} title={r.description}>
              <span className="tools-row-name">
                <span className="tools-row-label">{r.name}</span>
                {sort === 'calls' && <span className="tools-bar" style={{ '--w': `${(r.total / max) * 100}%` } as CSSProperties} />}
              </span>
              <span className="tools-num">{r.today || '·'}</span>
              <span className="tools-num">{r.week || '·'}</span>
              <span className="tools-num">{r.total || '·'}</span>
              <span className={`tools-num${rate >= 0.1 ? ' is-bad' : rate > 0 ? ' is-warn' : ''}`} title={`${r.errors} errors in ${r.total - r.unanswered} answered calls`}>{r.total ? pctText(rate) : '·'}</span>
              <span className="tools-num tools-time" title={r.p50 === null ? 'No answered calls' : `Typical ${ms(r.p50)}, worst case (p95) ${ms(r.p95)}`}>{r.p50 === null ? '·' : `${ms(r.p50)} / ${ms(r.p95)}`}</span>
            </div>
          )
        })}
      </div>
      <ContextMenu at={menu?.at ?? null} items={menu ? items(menu.name) : []} onClose={() => setMenu(null)} label="Tool menu" />
    </>
  )
}

const openAgentChat = (session: string): void => openAgent(session)

function ToolEntry({ tool }: { tool: ToolRow }) {
  const scroll = useScrollMemory(`tools.entry.${tool.name}`)
  const rate = failRate(tool)
  const detail = useToolCalls(tool)
  const calls = detail.value
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; a: AgentUse } | null>(null)
  const agentItems = (a: AgentUse): MenuItem[] => [
    { label: 'Open Chat', key: 'o', run: () => openAgentChat(a.session), disabled: a.session === '?' ? 'The call’s transcript isn’t known' : undefined },
    { label: 'Copy Agent Name', key: 'c', run: () => navigator.clipboard.writeText(a.agent) },
    { label: 'Copy Chat ID', run: () => navigator.clipboard.writeText(a.session) }
  ]
  return (
    <div className="tools-entry" role="region" aria-label={tool.name} ref={scroll.ref} onScroll={scroll.onScroll}>
      <header className="tools-entry-head">
        <h2 className="tools-entry-name">{tool.name}</h2>
        <div className="tools-kinds">
          {tool.kinds.length ? tool.kinds.map((k) => <span key={k} className="tools-kind">{KIND_LABEL[k]}</span>) : <span className="tools-kind is-gone">No chat kind has it now</span>}
        </div>
      </header>
      <p className="tools-desc">{tool.description}</p>
      <dl className="tools-stats">
        <Stat label="Today" value={tool.today.toLocaleString()} />
        <Stat label="This week" value={tool.week.toLocaleString()} about="The last 7 days" />
        <Stat label="Total" value={tool.total.toLocaleString()} />
        <Stat label="Failure rate" value={tool.total ? pctText(rate) : '—'} about={`${tool.errors} errors in ${tool.total - tool.unanswered} answered calls`} tone={rate >= 0.1 ? 'bad' : rate > 0 ? 'warn' : undefined} />
        <Stat label="Errors" value={tool.errors.toLocaleString()} />
        <Stat label="Typical (p50)" value={ms(tool.p50)} about="Median time from the call to its result" />
        <Stat label="Worst case (p95)" value={ms(tool.p95)} about="95% of calls returned within this" />
        <Stat label="Last used" value={since(tool.lastAt)} about={tool.lastAt ? new Date(tool.lastAt).toLocaleString() : 'Never called'} />
        {tool.unanswered > 0 && <Stat label="No result" value={tool.unanswered.toLocaleString()} about="Calls whose session stopped before they returned" />}
      </dl>

      {!calls && (
        <p className="muted">
          {detail.error ? <>Can’t load this tool’s calls: {detail.error} <button type="button" className="btn btn-sm" onClick={() => void detail.reload()}>Retry</button></> : tool.total ? 'Loading its calls…' : null}
        </p>
      )}

      {calls && calls.methods.length > 0 && (
        <section className="tools-section">
          <h3>Methods</h3>
          <table className="tools-table">
            <thead>
              <tr><th>Method</th><th>Tier</th><th>Today</th><th>Week</th><th>Total</th><th>Errors</th><th>p50</th><th>p95</th><th>Last</th></tr>
            </thead>
            <tbody>
              {calls.methods.map((m) => (
                <tr key={m.method}>
                  <td className="tools-cell-name" title={m.method}>{m.method}</td>
                  <td><span className={`tools-tier is-${m.tier}`} title={m.tier === 'confirm' ? 'Needs the user’s own words (user_said)' : m.tier === 'left_out' ? 'Not callable from a chat' : m.tier === 'act' ? 'Runs at once; undoable' : 'Only looks'}>{m.tier.replace('_', ' ')}</span></td>
                  <td>{m.today}</td><td>{m.week}</td><td>{m.total}</td><td className={m.errors ? 'is-bad' : undefined}>{m.errors}</td><td>{ms(m.p50)}</td><td>{ms(m.p95)}</td><td title={m.lastAt ? new Date(m.lastAt).toLocaleString() : undefined}>{since(m.lastAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {calls && <section className="tools-section">
        <h3>By agent</h3>
        {calls.agents.length ? (
          <table className="tools-table">
            <thead>
              <tr><th>Agent</th><th>Today</th><th>Week</th><th>Total</th><th>Errors</th><th>p50</th><th>p95</th><th>Last</th></tr>
            </thead>
            <tbody>
              {calls.agents.map((a) => (
                <tr key={a.session} className="tools-agent" data-action="ui.openAgent" onClick={() => a.session !== '?' && openAgentChat(a.session)} {...chatOpenProps(a.session !== '?' ? a.session : null)} onContextMenu={(e) => { e.preventDefault(); setMenu({ at: { x: e.clientX, y: e.clientY }, a }) }} title={`Open ${a.agent}’s chat`}>
                  <td className="tools-cell-name">{a.agent}</td>
                  <td>{a.today}</td><td>{a.week}</td><td>{a.total}</td><td className={a.errors ? 'is-bad' : undefined}>{a.errors}</td><td>{ms(a.p50)}</td><td>{ms(a.p95)}</td><td title={a.lastAt ? new Date(a.lastAt).toLocaleString() : undefined}>{since(a.lastAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">No agent has called it yet.</p>
        )}
      </section>}

      {calls && calls.slowest.length > 0 && (
        <section className="tools-section">
          <h3>Slowest calls</h3>
          <table className="tools-table">
            <thead>
              <tr><th>Took</th><th>Agent</th>{tool.name === 'app_call' && <th>Method</th>}<th>When</th></tr>
            </thead>
            <tbody>
              {calls.slowest.map((c, i) => (
                <tr key={`${c.at}-${i}`} className="tools-agent" onClick={() => c.session !== '?' && openAgentChat(c.session)} {...chatOpenProps(c.session !== '?' ? c.session : null)} title={`Open ${c.agent}’s chat`}>
                  <td className={c.error ? 'is-bad' : undefined}>{ms(c.ms)}{c.error ? ' · failed' : ''}</td>
                  <td className="tools-cell-name">{c.agent}</td>
                  {tool.name === 'app_call' && <td className="tools-cell-name">{c.method}</td>}
                  <td>{new Date(c.at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <ContextMenu at={menu?.at ?? null} items={menu ? agentItems(menu.a) : []} onClose={() => setMenu(null)} label="Agent menu" />
    </div>
  )
}

function Stat({ label, value, about, tone }: { label: string; value: string; about?: string; tone?: 'bad' | 'warn' }) {
  return (
    <div className="tools-stat" title={about}>
      <dt>{label}</dt>
      <dd className={tone ? `is-${tone}` : undefined}>{value}</dd>
    </div>
  )
}
