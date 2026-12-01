import type { ClaudeProject } from '../shared/projects'
import type { SessionSummary } from '../shared/sessions'

export function buildProjects(channels: any[], pinned: string[], byProject: Map<string, SessionSummary[]>): ClaudeProject[] {
  const projects: ClaudeProject[] = channels
    .filter((c) => c && typeof c.id === 'string' && !c.archived_at && !c.disabled_at)
    .map((c) => ({
      id: c.id,
      name: String(c.name ?? 'Untitled project'),
      icon: typeof c.icon === 'string' ? c.icon : null,
      color: typeof c.color === 'string' ? c.color : null,
      hasUnread: c.has_unread === true,
      lastMessageAt: typeof c.last_message_at === 'string' ? c.last_message_at : null,
      pinned: pinned.includes(c.id) ? pinned.indexOf(c.id) : null,
      me: meOf(c),
      sessions: byProject.get(c.id) ?? [],
      folders: folders(byProject.get(c.id) ?? [])
    }))
  return projects.sort((a, b) => (a.pinned ?? 1e9) - (b.pinned ?? 1e9) || (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? ''))
}

export const meOf = (c: any): string | null => (typeof c.membership?.account_id === 'string' ? c.membership.account_id : typeof c.created_by_account_id === 'string' ? c.created_by_account_id : null)

function folders(sessions: SessionSummary[]): string[] {
  const sorted = [...sessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  return [...new Set(sorted.flatMap((s) => (s.cwd ? [s.cwd] : [])))]
}
