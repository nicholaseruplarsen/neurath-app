import { openSession } from '@/data/chat-open'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { useAgentGraph, useAgentTranscript, type AgentGraph as Graph, type GraphNode } from '@/data/graph'
import { isActive, layoutGraph, nodeLine, shownState, roleLabel, statusLabel } from '@/data/graph-layout'
import { agentHash } from '@/data/graph-route'
import { lastPromptIndex, rowKey } from '@/data/transcript'
import { useTranscript } from '@/data/sessions'
import { segments, toolState, type Execution } from '@/data/tool-runs'
import { ToolRun } from '@/components/ToolRun'
import { foldsIntoRun } from '@/data/thread-messages'
import { Row } from '@/screens/Session'
import { useFollowBottom } from '@/data/follow-bottom'
import type { Provider, SessionTranscript, ShownItem, ToolItem } from '../../../shared/sessions'

const PEEK_ITEMS = 40

export function AgentGraph({
  provider,
  id,
  onOpenRoot,
  peek = true,
  selectedAgent,
  pollMs
}: {
  provider: Provider
  id: string
  onOpenRoot?: () => void
  peek?: boolean
  selectedAgent?: string
  pollMs?: number
}) {
  const { graph, loaded, error } = useAgentGraph(provider, id, pollMs)
  const [picked, setPicked] = useState<string | null>(null)
  const [full, setFull] = useState(false)
  const open = graph?.nodes.find((n) => n.ref?.kind === 'subagent' && n.ref.agentId === selectedAgent)
  const selected = peek ? picked : (open?.id ?? null)
  if (!loaded) return <p className="ag-empty muted small">Reading the session’s agents…</p>
  if (error && !graph)
    return (
      <p className="ag-empty small" role="alert">
        Can’t read this session’s agents: {error}
      </p>
    )
  if (!graph) return <p className="ag-empty muted small">No log for this chat yet. Its agents show here once it has run a turn.</p>
  const chosen = graph.nodes.find((n) => n.id === selected) ?? null
  const fullChosen = graph.nodes.find((n) => n.id === picked) ?? null
  return (
    <div className="ag">
      <div className="ag-head">
        <GraphSummary graph={graph} />
        <button type="button" className="icon-btn" aria-label="Expand the graph" title="Open the whole graph, laid out left to right" onClick={() => setFull(true)}>
          <Icon name="expand" size={13} />
        </button>
      </div>
      <GraphCanvas
        graph={graph}
        selected={selected}
        openableRoot={!!onOpenRoot}
        compact
        onSelect={(n) => {
          if (n.kind === 'orchestrator') onOpenRoot?.()
          else if (!peek && n.ref?.kind === 'session') openSession(n.ref)
          else if (!peek) n.ref && (window.location.hash = agentHash(n.ref).slice(1))
          else setPicked(n.id === picked ? null : n.id)
        }}
      />
      {graph.nodes.length === 1 && (
        <p className="ag-empty muted small">
          No agents spawned yet. When this chat starts subagents or drives Codex workers, each one shows here as it starts.
        </p>
      )}
      {peek && chosen && chosen.kind !== 'orchestrator' && (
        <AgentPeek key={chosen.id} node={chosen} sessionId={graph.sessionId} onClose={() => setPicked(null)} />
      )}
      {full && (
        <FullGraph graph={graph} onClose={() => setFull(false)}>
          <GraphCanvas
            graph={graph}
            selected={picked}
            openableRoot={!!onOpenRoot}
            compact={false}
            onSelect={(n) => (n.kind === 'orchestrator' ? onOpenRoot?.() : setPicked(n.id === picked ? null : n.id))}
          />
          {fullChosen && fullChosen.kind !== 'orchestrator' && (
            <AgentPeek key={fullChosen.id} node={fullChosen} sessionId={graph.sessionId} onClose={() => setPicked(null)} />
          )}
        </FullGraph>
      )}
    </div>
  )
}

function FullGraph({ graph, onClose, children }: { graph: Graph; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.focus()
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return (
    <div className="ag-full" role="dialog" aria-label={`Agents in ${graph.title}`} ref={ref} tabIndex={-1}>
      <header className="ag-full-head">
        <span className="ag-full-title">{graph.title}</span>
        <GraphSummary graph={graph} />
        <span className="conv-head-spacer" />
        <button type="button" className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      </header>
      <div className="ag-full-body">{children}</div>
    </div>
  )
}

function GraphSummary({ graph }: { graph: Graph }) {
  const agents = graph.nodes.filter((n) => n.kind !== 'orchestrator')
  const working = agents.filter((n) => isActive(shownState(n))).length
  const failed = agents.filter((n) => n.state === 'failed').length
  return (
    <div className="ag-summary small">
      <span>
        {agents.length} agent{agents.length === 1 ? '' : 's'}
      </span>
      {working > 0 && <span className="ag-summary-working">{working} working</span>}
      {failed > 0 && <span className="ag-summary-failed">{failed} failed</span>}
    </div>
  )
}

function GraphCanvas({
  graph,
  selected,
  onSelect,
  openableRoot,
  compact
}: {
  graph: Graph
  selected: string | null
  onSelect: (n: GraphNode) => void
  openableRoot: boolean
  compact: boolean
}) {
  const layout = layoutGraph(graph, compact ? 'indented' : 'wide')
  const last = useRef(new Map<string, GraphNode['state']>())
  const [ended, setEnded] = useState<Set<string>>(new Set())
  useEffect(() => {
    const now: string[] = []
    for (const n of graph.nodes) {
      const was = last.current.get(n.id)
      if (was && isActive(was) && !isActive(n.state)) now.push(n.id)
      last.current.set(n.id, n.state)
    }
    if (!now.length) return
    setEnded((s) => new Set([...s, ...now]))
    const t = setTimeout(() => setEnded((s) => new Set([...s].filter((id) => !now.includes(id)))), 1400)
    return () => clearTimeout(t)
  }, [graph])
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  return (
    <div className="ag-scroll">
      <div className="ag-canvas" data-shape={compact ? 'indented' : 'wide'} style={{ width: layout.width ?? '100%', height: layout.height }}>
        <svg className="ag-links" width={layout.width ?? '100%'} height={layout.height} aria-hidden>
          {layout.links.map((l) => {
            const state = shownState(l.to.node)
            const back = l.d.replace(/^M([\d.-]+),([\d.-]+) C([\d.-]+),([\d.-]+) ([\d.-]+),([\d.-]+) ([\d.-]+),([\d.-]+)$/, 'M$7,$8 C$5,$6 $3,$4 $1,$2')
            return (
              <g key={`${l.from.node.id}>${l.to.node.id}`} className="ag-link" data-state={state} data-kind={l.kind}>
                <path d={l.d} />
                {isActive(state) && !still && (
                  <circle r={2.5} className="ag-pulse">
                    <animateMotion dur="1.8s" repeatCount="indefinite" path={l.d} />
                  </circle>
                )}
                {ended.has(l.to.node.id) && !still && (
                  <circle r={3} className="ag-return">
                    <animateMotion dur="0.9s" repeatCount="1" fill="freeze" path={back} keyTimes="0;1" keySplines="0.2 0.8 0.2 1" calcMode="spline" />
                  </circle>
                )}
              </g>
            )
          })}
        </svg>
        {layout.placed.map(({ node: raw, x, y }) => {
          const node = { ...raw, state: shownState(raw) }
          return (
            <button
              key={node.id}
              type="button"
              className={`ag-node${node.id === selected ? ' is-selected' : ''}${ended.has(node.id) ? ' is-ending' : ''}`}
              data-kind={node.kind}
              data-state={node.state}
              style={{
                transform: `translate(${x}px, ${y}px)`,
                width: layout.nodeW ?? `calc(100% - ${x}px)`,
                height: layout.nodeH
              }}
              aria-pressed={node.kind === 'orchestrator' ? undefined : node.id === selected}
              aria-label={`${node.title}: ${statusLabel(node.state)}`}
              title={`${node.kind === 'orchestrator' && !openableRoot ? 'This is the conversation open now\n' : ''}${node.title}\n${statusLabel(node.state)}${roleLabel(node) ? ` · ${roleLabel(node)}${node.roleFrom === 'description' ? ' (read from its task)' : ''}` : ''}${node.evidence ? `\n${node.evidence}` : ''}`}
              disabled={node.kind === 'orchestrator' && !openableRoot}
              onClick={() => onSelect(node)}
            >
              <StateMark state={node.state} />
              <span className="ag-node-text">
                <span className="ag-node-title">
                  {node.kind !== 'orchestrator' && roleLabel(node) && <span className="ag-node-role">{roleLabel(node)}</span>}
                  {node.title}
                </span>
                <span className="ag-node-line">{nodeLine(node)}</span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function StateMark({ state }: { state: GraphNode['state'] }) {
  return (
    <span className="ag-mark" data-state={state}>
      {state === 'done' ? <Icon name="check" size={11} /> : state === 'failed' ? <Icon name="close" size={10} /> : null}
    </span>
  )
}

function AgentPeek({ node, sessionId, onClose }: { node: GraphNode; sessionId: string; onClose: () => void }) {
  const href = node.ref ? agentHash(node.ref) : null
  const live = isActive(shownState(node))
  return (
    <section className="ag-peek" aria-label={`${node.title}: what it is doing`}>
      <header className="ag-peek-head">
        <StateMark state={shownState(node)} />
        <span className="ag-peek-title">{node.title}</span>
        {href && (
          <a className="icon-btn" href={href} aria-label="Open this agent’s whole transcript" title="Open this agent’s whole transcript">
            <Icon name="external" size={13} />
          </a>
        )}
        <button type="button" className="icon-btn" aria-label="Close" title="Close" onClick={onClose}>
          <Icon name="close" size={13} />
        </button>
      </header>
      {!node.ref && (
        <div className="ag-peek-body">
          <p className="muted small">This agent is starting; its transcript opens as soon as its log appears.</p>
        </div>
      )}
      {node.ref?.kind === 'subagent' && <SubagentPeek sessionId={sessionId} agentId={node.ref.agentId} live={live} />}
      {node.ref?.kind === 'session' && <SessionPeek provider={node.ref.provider} id={node.ref.id} live={live} />}
    </section>
  )
}

function SubagentPeek({ sessionId, agentId, live }: { sessionId: string; agentId: string; live: boolean }) {
  const { transcript, error } = useAgentTranscript('claude-code', sessionId, agentId, PEEK_ITEMS, live)
  return <PeekRows transcript={transcript} error={error} live={live} provider="claude-code" keyPrefix={`agent:${sessionId}:${agentId}`} />
}

function SessionPeek({ provider, id, live }: { provider: Provider; id: string; live: boolean }) {
  const { transcript, loaded } = useTranscript(provider, id, PEEK_ITEMS)
  return <PeekRows transcript={loaded ? transcript : null} error={loaded && !transcript ? 'its thread is not on this Mac' : null} live={live} provider={provider} keyPrefix={`${provider}:${id}`} />
}

function PeekRows({ transcript, error, live, provider, keyPrefix }: { transcript: SessionTranscript | null; error: string | null; live: boolean; provider: Provider; keyPrefix: string }) {
  const scroller = useRef<HTMLDivElement>(null)
  const count = transcript?.items.length ?? 0
  const follow = useFollowBottom(scroller, [count])
  const execution: Execution = live ? 'unknown' : 'idle'
  const items = transcript?.items ?? []
  const lastPrompt = lastPromptIndex(items)
  const row = (item: ShownItem, i: number) => (
    <div key={item.index} data-index={item.index} className="t-row">
      <Row memoryKey={rowKey(item, `${keyPrefix}:${item.index}`)} item={item} provider={provider} cwd={transcript?.summary.cwd ?? undefined} execution={i > lastPrompt ? execution : 'idle'} />
    </div>
  )
  return (
    <div className="ag-peek-body" ref={scroller} onScroll={follow.onScroll}>
      {error && (
        <p className="small" role="alert">
          Can’t read this agent’s log: {error}
        </p>
      )}
      {!transcript && !error && <p className="muted small">Reading its log…</p>}
      {transcript && transcript.omitted > 0 && <p className="muted small ag-peek-more">{transcript.omitted} earlier items are in the whole transcript.</p>}
      {segments(
        items.map((item, i) => ({ item, i })),
        (r) => foldsIntoRun(r.item)
      ).map((seg) =>
        seg.kind === 'one' ? (
          row(seg.row.item, seg.row.i)
        ) : (
          <ToolRun
            key={`run:${seg.rows[0].item.index}`}
            items={seg.rows.map((r) => r.item as ToolItem)}
            states={seg.rows.map((r) => toolState(r.item as ToolItem, r.i > lastPrompt ? execution : 'idle'))}
            indices={seg.rows.map((r) => r.item.index)}
            memoryKey={`${keyPrefix}:${seg.rows[0].item.index}`}
          >
            {seg.rows.map((r) => row(r.item, r.i))}
          </ToolRun>
        )
      )}
    </div>
  )
}
