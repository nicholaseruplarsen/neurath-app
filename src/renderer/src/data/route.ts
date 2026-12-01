import { useEffect, useState } from 'react'
import { openingChat } from '@/data/chat-open'
import { openAgent } from '@/data/home'
import type { Provider } from '@/data/sessions'

export type Route = 'overview' | 'conversation' | 'handoff' | 'conversations' | 'session' | 'project' | 'projects' | 'graph' | 'files' | 'harness' | 'compute' | 'wr-overview' | 'runs' | 'change' | 'machines' | 'architecture' | 'skills' | 'status' | 'notes' | 'tools' | 'releases' | 'agent' | 'org' | 'notebooks' | 'learn' | 'paper' | 'tracker' | 'traces' | 'discover' | 'team' | 'companies' | 'gridex' | 'life'
const ROUTES: Route[] = ['life', 'companies', 'gridex','discover', 'traces', 'org', 'notebooks', 'tracker','overview', 'conversation', 'handoff', 'conversations', 'session', 'project', 'projects', 'graph', 'files', 'harness', 'compute', 'wr-overview', 'runs', 'change', 'machines', 'architecture', 'skills', 'status', 'notes', 'tools', 'releases', 'agent', 'learn', 'paper', 'team']

interface Location {
  route: Route
  session?: { provider: Provider; id: string; agent?: string }
  project?: string
  change?: { path?: string; sha?: string }
  agent?: string
  trace?: string
}

function readLocation(): Location {
  const [head, ...rest] = window.location.hash.replace(/^#\/?/, '').split('/')
  if (head === 'session' && (rest[0] === 'claude-code' || rest[0] === 'codex') && rest[1]) {
    const agent = rest[2] === 'agent' && rest[3] ? decodeURIComponent(rest[3]) : undefined
    const id = decodeURIComponent(rest[1])
    if (rest[0] === 'claude-code') openingChat(id)
    return { route: 'session', session: { provider: rest[0], id, ...(agent ? { agent } : {}) } }
  }
  if (head === 'agent' && rest[0]) return { route: 'agent', agent: decodeURIComponent(rest[0]) }
  if (head === 'traces') return { route: 'traces', ...(rest[0] ? { trace: decodeURIComponent(rest.join('/')) } : {}) }
  if (head === 'project' && rest[0]) return { route: 'project', project: decodeURIComponent(rest[0]) }
  if (head === 'change' && rest[0] === 'worktree' && rest[1]) return { route: 'change', change: { path: decodeURIComponent(rest[1]) } }
  if (head === 'change' && rest[0] === 'commit' && rest[1]) return { route: 'change', change: { sha: rest[1] } }
  if (head === 'runs') {
    history.replaceState(null, '', `#/tracker${rest[0] ? `/card:${rest[0]}` : ''}`)
    return { route: 'tracker' }
  }
  if (head === 'mlflow') {
    history.replaceState(null, '', `#/tracker${rest[0] ? `/${rest[0]}` : ''}`)
    return { route: 'tracker' }
  }
  if (head === 'experiments') {
    history.replaceState(null, '', '#/graph')
    return { route: 'graph' }
  }
  if (head === 'research') {
    history.replaceState(null, '', '#/wr-overview')
    return { route: 'wr-overview' }
  }
  if (head === 'venture') {
    history.replaceState(null, '', '#/harness')
    void window.neurath?.call<{ id: string } | null>('venture.orchestrator').then((o) => o && openAgent(o.id), () => undefined)
    return { route: 'harness' }
  }
  if (head === 'skypilot') {
    history.replaceState(null, '', '#/compute')
    return { route: 'compute' }
  }
  if (head === 'jarvis') {
    history.replaceState(null, '', '#/harness')
    openAgent(rest[0] ? decodeURIComponent(rest[0]) : null)
    return { route: 'harness' }
  }
  const r = head as Route
  return { route: ROUTES.includes(r) && r !== 'session' && r !== 'project' && r !== 'change' && r !== 'agent' ? r : 'harness' }
}

export function useRoute(): [Location, (r: Route) => void] {
  const [loc, setLoc] = useState<Location>(() => {
    if (!window.location.hash) {
      try {
        const saved = localStorage.getItem('neurath.location')
        if (saved?.startsWith('#/')) history.replaceState(null, '', saved)
      } catch { }
    }
    return readLocation()
  })
  useEffect(() => {
    const onHash = () => {
      setLoc(readLocation())
      try { localStorage.setItem('neurath.location', window.location.hash) } catch { }
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  return [loc, (r) => (window.location.hash = `/${r}`)]
}

export function useBackendStatus(): 'ready' | 'restarting' {
  const [status, setStatus] = useState<'ready' | 'restarting'>('ready')
  useEffect(() => {
    const api = window.neurath.backend
    if (!api) return
    api.status().then(setStatus, () => undefined)
    return api.onStatus(setStatus)
  }, [])
  return status
}
