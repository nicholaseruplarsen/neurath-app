import { resolve } from 'node:path'
import { execFile, execFileSync } from 'node:child_process'
import type { AgentKind, CiState, PrState, PullRequest } from '../shared/agents'

const CACHE_MS = 5_000
const GH_PATHS = ['gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh']

const QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    pullRequests(first: 100, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes {
        number title url state isDraft headRefName body additions deletions updatedAt mergedAt mergeCommit { oid }
        author { login }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
      }
    }
  }
}`

const MERGED_QUERY = `query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(first: 100, after: $after, states: MERGED, orderBy: { field: CREATED_AT, direction: DESC }) {
      nodes { number title url state isDraft headRefName updatedAt mergedAt mergeCommit { oid } author { login } }
      pageInfo { hasNextPage endCursor }
    }
  }
}`
const MERGED_CACHE_MS = 10 * 60_000
const MERGED_PAGES = 20

export type PullsResult = { ok: true; repo: string; pulls: PullRequest[]; fetchedAt: string } | { ok: false; repo: string; error: string }

export class GitHubClient {
  readonly repo: string
  private readonly api: string
  private readonly envToken: string | undefined
  private token: string | null = null
  private cached: { at: number; result: PullsResult } | null = null
  private inflight: Promise<PullsResult> | null = null

  constructor(private env: NodeJS.ProcessEnv = process.env) {
    this.repo = env.HARNESS_GITHUB_REPO || repositoryFromRemote(env.HARNESS_REPO_DIR || resolve(__dirname, '../..')) || ''
    this.api = (env.HARNESS_GITHUB_API || 'https://api.github.com').replace(/\/+$/, '')
    this.envToken = env.HARNESS_GITHUB_TOKEN || env.GITHUB_TOKEN || env.GH_TOKEN || undefined
  }

  pulls(fresh = false): Promise<PullsResult> {
    if (!fresh && this.cached && Date.now() - this.cached.at < CACHE_MS) return Promise.resolve(this.cached.result)
    this.inflight ??= this.fetchPulls()
      .then((result) => {
        this.cached = { at: Date.now(), result }
        return result
      })
      .finally(() => (this.inflight = null))
    return this.inflight
  }

  private merged: { at: number; result: Promise<PullsResult> } | null = null

  mergedPulls(): Promise<PullsResult> {
    if (this.merged && Date.now() - this.merged.at < MERGED_CACHE_MS) return this.merged.result
    const result = this.fetchMerged()
    this.merged = { at: Date.now(), result }
    result.then((r) => !r.ok && this.merged?.result === result && (this.merged = null))
    return result
  }

  private async fetchMerged(): Promise<PullsResult> {
    if (!this.repo) return { ok: false, repo: 'not configured', error: 'No GitHub origin remote. Set HARNESS_GITHUB_REPO to owner/repository.' }
    const [owner, name] = this.repo.split('/')
    const pulls: PullRequest[] = []
    try {
      const token = this.envToken ?? (this.token ??= await ghToken(this.env))
      if (!token) return { ok: false, repo: this.repo, error: 'no GitHub token: set GITHUB_TOKEN or run `gh auth login`' }
      let after: string | null = null
      for (let page = 0; page < MERGED_PAGES; page++) {
        const res = await fetch(`${this.api}/graphql`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'neurath' },
          body: JSON.stringify({ query: MERGED_QUERY, variables: { owner, name, after } }),
          signal: AbortSignal.timeout(15_000)
        })
        if (res.status === 401) this.token = null
        if (!res.ok) throw new Error(`${res.status} ${res.statusText} from GitHub`)
        const body = (await res.json()) as { data?: any; errors?: { message: string }[] }
        if (body.errors?.length) throw new Error(body.errors[0].message)
        const prs = body.data?.repository?.pullRequests
        pulls.push(...((prs?.nodes ?? []) as any[]).map(toPull))
        if (!prs?.pageInfo?.hasNextPage) break
        after = prs.pageInfo.endCursor
      }
      return { ok: true, repo: this.repo, pulls, fetchedAt: new Date().toISOString() }
    } catch (e) {
      return { ok: false, repo: this.repo, error: describe(e) }
    }
  }

  private async fetchPulls(): Promise<PullsResult> {
    if (!this.repo) return { ok: false, repo: 'not configured', error: 'No GitHub origin remote. Set HARNESS_GITHUB_REPO to owner/repository.' }
    const [owner, name] = this.repo.split('/')
    try {
      const token = this.envToken ?? (this.token ??= await ghToken(this.env))
      if (!token) return { ok: false, repo: this.repo, error: 'no GitHub token: set GITHUB_TOKEN or run `gh auth login`' }
      const res = await fetch(`${this.api}/graphql`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'neurath' },
        body: JSON.stringify({ query: QUERY, variables: { owner, name } }),
        signal: AbortSignal.timeout(10_000)
      })
      if (res.status === 401) this.token = null
      if (!res.ok) throw new Error(`${res.status} ${res.statusText} from GitHub`)
      const body = (await res.json()) as { data?: any; errors?: { message: string }[] }
      if (body.errors?.length) throw new Error(body.errors[0].message)
      const nodes: any[] = body.data?.repository?.pullRequests?.nodes ?? []
      return { ok: true, repo: this.repo, pulls: nodes.map(toPull), fetchedAt: new Date().toISOString() }
    } catch (e) {
      return { ok: false, repo: this.repo, error: describe(e) }
    }
  }
}

function ghToken(env: NodeJS.ProcessEnv): Promise<string | null> {
  const paths = env.HARNESS_GH_PATH ? [env.HARNESS_GH_PATH] : GH_PATHS
  return paths.reduce<Promise<string | null>>(
    (found, bin) =>
      found.then(
        (t) =>
          t ??
          new Promise((resolve) =>
            execFile(bin, ['auth', 'token'], { timeout: 5000, env }, (err, out) => resolve(err ? null : out.trim() || null))
          )
      ),
    Promise.resolve(null)
  )
}

function toPull(n: any): PullRequest {
  const body: string = n.body ?? ''
  const branch: string = n.headRefName ?? ''
  const sessionUrl = body.match(/https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+/)?.[0] ?? null
  return {
    number: n.number,
    title: n.title,
    url: n.url,
    state: prState(n.state, n.isDraft),
    branch,
    author: n.author?.login ?? null,
    additions: n.additions ?? 0,
    deletions: n.deletions ?? 0,
    ci: ciState(n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state),
    updatedAt: n.updatedAt,
    mergedAt: n.mergedAt ?? null,
    mergeCommit: n.mergeCommit?.oid ?? null,
    sessionUrl,
    threadUrl: body.match(/https:\/\/claude\.ai\/code\/project\/[^\s)]+thread=cmsg_[A-Za-z0-9]+/)?.[0] ?? null,
    agent: agentOf(branch, body, sessionUrl)
  }
}

function prState(state: string, draft: boolean): PrState {
  if (state === 'MERGED') return 'merged'
  if (state === 'CLOSED') return 'closed'
  return draft ? 'draft' : 'open'
}

function ciState(rollup: string | undefined): CiState {
  switch (rollup) {
    case 'SUCCESS':
      return 'passing'
    case 'FAILURE':
    case 'ERROR':
      return 'failing'
    case 'PENDING':
    case 'EXPECTED':
      return 'running'
    default:
      return 'none'
  }
}

function agentOf(branch: string, body: string, sessionUrl: string | null): AgentKind {
  if (branch.startsWith('codex/') || /generated (with|by) codex/i.test(body)) return 'codex'
  if (branch.startsWith('claude/') || sessionUrl || /Generated with \[Claude Code\]/.test(body)) return 'claude'
  return 'person'
}

function describe(e: unknown): string {
  const err = e as { cause?: { code?: string; message?: string }; name?: string; message?: string }
  if (err?.cause?.code === 'ECONNREFUSED') return 'connection refused'
  if (err?.name === 'TimeoutError') return 'timed out'
  if (err?.cause?.message) return `${err.message}: ${err.cause.message}`
  return err?.message ?? String(e)
}

export function repositoryFromRemote(cwd: string): string | null {
  try {
    const remote = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd, encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    return remote.match(/^(?:https?:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+\/[^/]+?)(?:\.git)?\/?$/)?.[1] ?? null
  } catch { return null }
}
