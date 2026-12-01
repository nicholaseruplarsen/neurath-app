import type { Provider } from './sessions'

export type PrState = 'draft' | 'open' | 'merged' | 'closed'
export type CiState = 'passing' | 'failing' | 'running' | 'none'
export type AgentKind = 'claude' | 'codex' | 'person'

export interface PullRequest {
  number: number
  title: string
  url: string
  state: PrState
  branch: string
  author: string | null
  additions: number
  deletions: number
  ci: CiState
  updatedAt: string
  mergedAt?: string | null
  mergeCommit?: string | null
  sessionUrl: string | null
  threadUrl: string | null
  agent: AgentKind
}

export interface LocalSessionRef {
  provider: Provider
  id: string
  title: string
  updatedAt: string
}

export interface AgentWork {
  key: string
  title: string
  agent: AgentKind
  where: 'cloud' | 'mac' | null
  branch: string | null
  pr: PullRequest | null
  sessions: LocalSessionRef[]
  updatedAt: string
}

export type GitHubStatus = { ok: true; repo: string; fetchedAt: string } | { ok: false; repo: string; error: string }

export interface AgentsResult {
  github: GitHubStatus
  items: AgentWork[]
}
