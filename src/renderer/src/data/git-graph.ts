import { useEffect, useState } from 'react'
import type { GitGraph, GitGraphCommit, GitGraphWorktree } from '../../../shared/git-graph'

export const GRAPH_ROW = 22
const GRAPH_LANE = 12
export const GRAPH_PAD = 9

export interface GraphNode {
  commit: GitGraphCommit
  row: number
  lane: number
  merge: boolean
  agents: GitGraphWorktree[]
  pending?: GitGraphWorktree
}

export interface GraphEdge {
  key: string
  from: { row: number; lane: number }
  to: { row: number; lane: number }
  bendAtStart: boolean
  lane: number
}

interface GraphLayout {
  nodes: GraphNode[]
  edges: GraphEdge[]
  lanes: number
  releases: number[]
  hasMain: boolean
}

export const MAIN_LANE = 0
export const DEV_LANE = 1
export const isRelease = (r: string) => /^\d+\.\d+$/.test(r) || r === 'main'
const isTrunk = (b: string) => b === 'dev' || isRelease(b)

export const isAgent = (w: GitGraphWorktree, mainPath?: string) => w.path !== mainPath && !isTrunk(w.branch ?? '')

export function layoutGraph(graph: GitGraph): GraphLayout {
  const mainPath = graph.worktrees[0]?.path
  const pending: GitGraphCommit[] = graph.worktrees
    .filter((w) => isAgent(w, mainPath) && w.dirty > 0 && w.head)
    .map((w) => ({ sha: `wt:${w.path}`, parents: [w.head!], subject: `${w.dirty} uncommitted`, time: Date.now(), refs: [] }))
  const commits = [...pending, ...graph.commits]
  const row = new Map(commits.map((c, i) => [c.sha, i]))
  const bySha = new Map(commits.map((c) => [c.sha, c]))
  const lane = new Map<string, number>()
  const tipOf = (name: string) => graph.commits.find((c) => c.refs.includes(name))?.sha
  const releaseTip = graph.commits.find((c) => c.refs.some(isRelease))?.sha
  const walk = (from: string | undefined, l: number) => {
    const chain: string[] = []
    for (let sha = from; sha && bySha.has(sha) && !lane.has(sha); sha = bySha.get(sha)!.parents[0]) chain.push(sha)
    for (const sha of chain) lane.set(sha, l)
    return chain
  }
  walk(tipOf('dev') ?? graph.commits[0]?.sha, DEV_LANE)
  walk(releaseTip, MAIN_LANE)
  const busy: [number, number][][] = []
  const side = (from: string) => {
    const chain = walk(from, -1)
    if (!chain.length) return
    const top = row.get(chain[0])!
    const last = bySha.get(chain[chain.length - 1])!
    const bottom = last.parents[0] && row.has(last.parents[0]) ? row.get(last.parents[0])! : commits.length
    let merged = top
    for (const c of commits) if (c.parents.slice(1).includes(chain[0])) merged = Math.min(merged, row.get(c.sha)!)
    let i = 0
    while ((busy[i] ?? []).some(([a, b]) => merged <= b && bottom >= a)) i++
    ;(busy[i] ??= []).push([merged, bottom])
    for (const sha of chain) lane.set(sha, DEV_LANE + 1 + i)
  }
  for (const c of pending) side(c.sha)
  for (const c of graph.commits) for (const r of c.refs) if (!r.startsWith('tag:') && !isTrunk(r)) side(c.sha)
  for (const c of commits) for (const p of c.parents.slice(1)) side(p)
  for (const c of commits) if (!lane.has(c.sha)) side(c.sha)

  const nodes: GraphNode[] = commits.map((commit, r) => {
    const wt = commit.sha.startsWith('wt:') ? graph.worktrees.find((w) => `wt:${w.path}` === commit.sha) : undefined
    return {
      commit,
      row: r,
      lane: lane.get(commit.sha) ?? DEV_LANE,
      merge: commit.parents.length > 1,
      agents: graph.worktrees.filter((w) => w.head === commit.sha && isAgent(w, mainPath)),
      pending: wt
    }
  })
  const edges: GraphEdge[] = []
  for (const n of nodes)
    n.commit.parents.forEach((parent, i) => {
      const p = row.has(parent) ? nodes[row.get(parent)!] : null
      const to = p ? { row: p.row, lane: p.lane } : { row: commits.length, lane: n.lane }
      edges.push({ key: `${n.commit.sha}>${parent}`, from: { row: n.row, lane: n.lane }, to, bendAtStart: i > 0, lane: i > 0 ? to.lane : n.lane })
    })
  const releases = nodes.filter((n) => n.lane === DEV_LANE && n.commit.refs.some((r) => isRelease(r) || r.startsWith('tag:'))).map((n) => n.row)
  return {
    nodes,
    edges,
    lanes: Math.max(DEV_LANE + 1, ...nodes.map((n) => n.lane + 1)),
    releases,
    hasMain: releaseTip !== undefined
  }
}

const GRAPH_MAIN_GAP = 10
export const laneX = (lane: number) => GRAPH_PAD + lane * GRAPH_LANE + (lane > MAIN_LANE ? GRAPH_MAIN_GAP : 0)
export const rowY = (row: number) => row * GRAPH_ROW + GRAPH_ROW / 2

export function edgePath(e: GraphEdge): string {
  const x1 = laneX(e.from.lane)
  const y1 = rowY(e.from.row)
  const x2 = laneX(e.to.lane)
  const y2 = rowY(e.to.row)
  if (x1 === x2) return `M${x1} ${y1}V${y2}`
  const r = GRAPH_ROW * 0.75
  if (e.bendAtStart) return `M${x1} ${y1}C${x1} ${y1 + r} ${x2} ${y1} ${x2} ${y1 + r}V${y2}`
  return `M${x1} ${y1}V${y2 - r}C${x1} ${y2} ${x2} ${y2 - r} ${x2} ${y2}`
}

const LANE_COLORS = ['#8a8a8a', '#5b8def', '#e3a33b', '#d0517a', '#4fb3a4', '#9b7be8', '#c7773d', '#6ab04c', '#e06c5a']
export const laneColor = (lane: number) => LANE_COLORS[lane % LANE_COLORS.length]

export function agentName(w: GitGraphWorktree): string {
  return w.path.split('/').pop() || w.branch || 'worktree'
}

export function refLabels(refs: string[]): { name: string; tag: boolean }[] {
  const rank = (r: string) => (isRelease(r) ? 0 : r === 'dev' ? 1 : r.startsWith('tag:') ? 2 : 3)
  return [...refs].sort((a, b) => rank(a) - rank(b)).map((r) => ({ name: r.replace(/^tag:/, ''), tag: r.startsWith('tag:') }))
}

export function rowHash(n: GraphNode): string {
  const wt = n.pending ?? n.agents[0]
  return wt ? `#/change/worktree/${encodeURIComponent(wt.path)}` : `#/change/commit/${n.commit.sha}`
}

export function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => {
    const on = () => setHash(window.location.hash)
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return hash
}

const DEV_SHOWN = 4

export function graphFold(layout: GraphLayout): { last: number; main: number | null } | null {
  const dev = layout.nodes.filter((n) => n.lane === DEV_LANE)
  if (dev.length <= DEV_SHOWN) return null
  const last = dev[DEV_SHOWN - 1].row
  const main = layout.nodes.find((n) => n.commit.refs.some(isRelease))
  return { last, main: main && main.row > last + 1 ? main.row : null }
}

export const GRAPH_POLL_MS = 10_000
