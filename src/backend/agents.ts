import type { AgentsResult, AgentWork } from '../shared/agents'
import type { SessionSummary } from '../shared/sessions'
import type { GitHubClient } from './github'
import type { SessionCatalog } from './sessions'

const LOCAL_WINDOW_MS = 3 * 24 * 3600_000

export function inRepo(cwd: string | null, repoDir = process.env.HARNESS_REPO_DIR): boolean {
  if (!cwd) return false
  if (repoDir) return cwd === repoDir || cwd.startsWith(`${repoDir.replace(/\/+$/, '')}/`)
  return /\/(neurath|harness)(-tasks(?:\.noindex)?\/[^/]+)?(\/|$)|\/\.neurath\/tasks\.noindex\/[^/]+(\/|$)/.test(cwd)
}

export async function listAgents(client: GitHubClient, sessions: SessionCatalog, now = Date.now(), fresh = false): Promise<AgentsResult> {
  const [pulls, all] = await Promise.all([client.pulls(fresh), sessions.list()])
  const local = all.filter((s) => inRepo(s.cwd))
  const byBranch = new Map<string, SessionSummary[]>()
  for (const s of local) if (s.branch) byBranch.set(s.branch, [...(byBranch.get(s.branch) ?? []), s])

  const items: AgentWork[] = []
  const claimed = new Set<SessionSummary>()
  for (const pr of pulls.ok ? pulls.pulls : []) {
    const mine = byBranch.get(pr.branch) ?? []
    mine.forEach((s) => claimed.add(s))
    const newest = [pr.updatedAt, ...mine.map((s) => s.updatedAt)].sort().at(-1)!
    items.push({
      key: `pr:${pr.number}`,
      title: pr.title,
      agent: pr.agent !== 'person' ? pr.agent : mine[0] ? agentOfProvider(mine[0]) : 'person',
      where: mine.length ? 'mac' : pr.sessionUrl ? 'cloud' : null,
      branch: pr.branch,
      pr,
      sessions: mine.map(ref),
      updatedAt: newest
    })
  }
  for (const s of local) {
    if (claimed.has(s) || now - Date.parse(s.updatedAt) > LOCAL_WINDOW_MS) continue
    items.push({ key: `session:${s.provider}:${s.id}`, title: s.title, agent: agentOfProvider(s), where: 'mac', branch: s.branch, pr: null, sessions: [ref(s)], updatedAt: s.updatedAt })
  }

  const done = (w: AgentWork) => w.pr?.state === 'merged' || w.pr?.state === 'closed'
  items.sort((a, b) => Number(done(a)) - Number(done(b)) || b.updatedAt.localeCompare(a.updatedAt))
  const github = pulls.ok ? { ok: true as const, repo: pulls.repo, fetchedAt: pulls.fetchedAt } : { ok: false as const, repo: pulls.repo, error: pulls.error }
  return { github, items }
}

function agentOfProvider(s: SessionSummary) {
  return s.provider === 'codex' ? ('codex' as const) : ('claude' as const)
}

function ref(s: SessionSummary) {
  return { provider: s.provider, id: s.id, title: s.title, updatedAt: s.updatedAt }
}
