import { useMemo, useRef, useState, type CSSProperties } from 'react'
import type { GitGraph as Graph, GitGraphWorktree } from '../../../shared/git-graph'
import { usePolled } from '@/data/polled'
import { openWorktreeChat } from '@/data/worktree-chats'
import { agentName, DEV_LANE, edgePath, GRAPH_PAD, GRAPH_ROW, graphFold, isAgent, isRelease, laneColor, laneX, layoutGraph, GRAPH_POLL_MS, MAIN_LANE, refLabels, rowHash, rowY, useHash, type GraphNode } from '@/data/git-graph'
import { Icon } from './icons'

export function GitGraph() {
  const [open, setOpen] = useState(true)
  const graph = usePolled<Graph>('repo.graph', () => window.neurath.call('repo.graph', 60) as Promise<Graph>, GRAPH_POLL_MS)
  const layout = useMemo(() => (graph.value ? layoutGraph(graph.value) : null), [graph.value])
  const seen = useRef<Set<string> | null>(null)
  const fresh = useMemo(() => {
    const out = new Set<string>()
    if (!layout) return out
    if (seen.current) for (const n of layout.nodes) if (!seen.current.has(n.commit.sha)) out.add(n.commit.sha)
    seen.current = new Set([...(seen.current ?? []), ...layout.nodes.map((n) => n.commit.sha)])
    return out
  }, [layout])
  const mainPath = graph.value?.worktrees[0]?.path
  const hash = useHash()
  const width = layout ? laneX(layout.lanes - 1) + GRAPH_PAD : 0
  const agents = graph.value ? graph.value.worktrees.filter((w) => isAgent(w, mainPath)).length : 0
  const fold = layout ? graphFold(layout) : null
  const [scrolled, setScrolled] = useState(0)
  const foldHeight = fold ? (fold.last + 2) * GRAPH_ROW - 4 : undefined
  const seenTo = scrolled + (foldHeight ?? 0)
  const mainShown = !fold || fold.main === null || seenTo >= (fold.main + 1) * GRAPH_ROW
  const faded = fold !== null && layout !== null && (!mainShown || (fold.main === null && seenTo < layout.nodes.length * GRAPH_ROW - 2))
  const mainNode = fold && fold.main !== null && layout ? layout.nodes[fold.main] : null

  return (
    <section className="git-graph" aria-label="Git graph">
      <button type="button" className="git-graph-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="chevronRight" size={12} className={`chev${open ? ' is-open' : ''}`} />
        <span>Graph</span>
        {graph.value && <span className="git-graph-count">{agents === 1 ? '1 agent' : `${agents} agents`}</span>}
      </button>
      {open && (
        <>
          <div
            className={`git-graph-body${fold ? ' is-folded' : ''}${faded ? ' is-faded' : ''}`}
            style={foldHeight ? { maxHeight: foldHeight } : undefined}
            onScroll={(e) => setScrolled(e.currentTarget.scrollTop)}
          >
            {graph.error && !layout && <p className="git-graph-empty">Can't read the repo: {graph.error}</p>}
            {!graph.error && !layout && <p className="git-graph-empty">Reading the repo…</p>}
            {layout && layout.nodes.length === 0 && <p className="git-graph-empty">No commits yet</p>}
            {layout && layout.nodes.length > 0 && (
              <div className="git-graph-canvas" style={{ height: layout.nodes.length * GRAPH_ROW }}>
                <svg className="git-graph-svg" width={width} height={layout.nodes.length * GRAPH_ROW} aria-hidden>
                  {layout.hasMain && <path className="git-main-lane" d={`M${laneX(MAIN_LANE)} 0V${layout.nodes.length * GRAPH_ROW}`} stroke={laneColor(MAIN_LANE)} />}
                  {layout.releases.map((r) => {
                    const m = laneX(MAIN_LANE)
                    const y = rowY(r)
                    const c = laneColor(MAIN_LANE)
                    return (
                      <g key={`rel${r}`} className="git-release">
                        <path d={`M${laneX(DEV_LANE)} ${y}H${m + 5}`} stroke={c} />
                        <path d={`M${m + 4} ${y}l3.5 -2.5v5z`} style={{ fill: c }} stroke="none" />
                        <circle cx={m} cy={y} r={3.5} fill={c} />
                      </g>
                    )
                  })}
                  {layout.edges.map((e) => (
                    <path key={e.key} d={edgePath(e)} stroke={laneColor(e.lane)} className={fresh.has(e.key.split('>')[0]) ? 'is-new' : undefined} />
                  ))}
                  {layout.nodes.map((n) => {
                    const x = laneX(n.lane)
                    const y = rowY(n.row)
                    const c = laneColor(n.lane)
                    const agent = n.agents.length > 0 || n.pending
                    if (n.pending)
                      return (
                        <g key={n.commit.sha} className={fresh.has(n.commit.sha) ? 'git-node is-new' : 'git-node'} style={{ transformOrigin: `${x}px ${y}px` }}>
                          <circle className="git-pulse is-working" cx={x} cy={y} r={7} stroke={c} />
                          <circle cx={x} cy={y} r={3.5} fill="var(--bg-sunken)" stroke={c} strokeWidth={1.4} strokeDasharray="2 1.6" />
                        </g>
                      )
                    return (
                      <g key={n.commit.sha} className={fresh.has(n.commit.sha) ? 'git-node is-new' : 'git-node'} style={{ transformOrigin: `${x}px ${y}px` }}>
                        {agent && <circle className="git-pulse" cx={x} cy={y} r={7} stroke={c} />}
                        {n.merge ? <circle cx={x} cy={y} r={4} fill="var(--bg-sunken)" stroke={c} strokeWidth={1.6} /> : <circle cx={x} cy={y} r={3.5} fill={c} />}
                      </g>
                    )
                  })}
                </svg>
                {layout.nodes.map((n) => (
                  <GraphRow
                    key={n.commit.sha}
                    node={n}
                    hash={hash}
                    fresh={fresh.has(n.commit.sha)}
                    style={{
                      top: n.row * GRAPH_ROW,
                      left: width,
                      height: GRAPH_ROW
                    }}
                  />
                ))}
              </div>
            )}
          </div>
          {mainNode && !mainShown && (
            <div className="git-graph-main" style={{ height: GRAPH_ROW }}>
              <svg className="git-graph-svg" width={width} height={GRAPH_ROW} aria-hidden>
                <path d={`M${laneX(MAIN_LANE)} 0V${GRAPH_ROW}`} stroke={laneColor(MAIN_LANE)} />
                <path d={`M${laneX(DEV_LANE)} 0V${GRAPH_ROW / 2}H${laneX(MAIN_LANE) + 5}`} stroke={laneColor(DEV_LANE)} />
                <path d={`M${laneX(MAIN_LANE) + 4} ${GRAPH_ROW / 2}l3.5 -2.5v5z`} style={{ fill: laneColor(MAIN_LANE) }} stroke="none" />
                <circle cx={laneX(MAIN_LANE)} cy={GRAPH_ROW / 2} r={3.5} fill={laneColor(MAIN_LANE)} />
                <circle cx={laneX(DEV_LANE)} cy={GRAPH_ROW / 2} r={3.5} fill={laneColor(DEV_LANE)} />
              </svg>
              <GraphRow node={mainNode} hash={hash} fresh={false} style={{ top: 0, left: width, height: GRAPH_ROW }} />
            </div>
          )}
        </>
      )}
    </section>
  )
}

function GraphRow({ node: n, hash, fresh, style }: { node: GraphNode; hash: string; fresh: boolean; style: CSSProperties }) {
  const tips: GitGraphWorktree[] = n.pending ? [n.pending] : n.agents
  const labels = refLabels(n.commit.refs).filter((l) => !tips.some((a) => a.branch === l.name && agentName(a) === l.name))
  const href = rowHash(n)
  return (
    <a
      href={href}
      aria-current={hash === href ? 'page' : undefined}
      onClick={(e) => {
        if (!tips[0] || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
        e.preventDefault()
        void openWorktreeChat(tips[0], href)
      }}
      className={`git-row${fresh ? ' is-new' : ''}`}
      style={style}
      title={`${n.commit.sha.slice(0, 7)} · ${new Date(n.commit.time).toLocaleString()}\n${n.commit.subject}`}
    >
      {labels.map((l) => (
        <span key={l.name} className={`git-ref${l.tag ? ' is-tag' : ''}${isRelease(l.name) || l.name === 'dev' ? ' is-trunk' : ''}`} style={{ color: laneColor(n.lane) }}>
          {l.name}
        </span>
      ))}
      {tips.map((a) => (
        <span key={a.path} className="git-agent" title={`${a.path}${a.dirty ? ` · ${a.dirty} changed` : ''}`}>
          {agentName(a)}
          {n.pending && <span className="git-dirty">+{a.dirty}</span>}
        </span>
      ))}
      <span className={n.pending ? 'git-subject is-pending' : 'git-subject'}>{n.pending ? 'working…' : n.commit.subject}</span>
    </a>
  )
}
