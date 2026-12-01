import { usePolled } from './polled'
import { openAgent } from './home'
import type { Field, ProjectSpend, ProjectsStatusView } from '../../../shared/project-status'

export const PROJECTS_STATUS_KEY = 'projects.status'

export function useProjectsStatus(contentWaitsForIt = true) {
  return usePolled<ProjectsStatusView | null>(PROJECTS_STATUS_KEY, () => window.neurath.call<ProjectsStatusView | null>('projects.status'), 30_000, contentWaitsForIt)
}

export const openAgentChat = (id: string): void => openAgent(id)

const money = (n: number) => `$${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString('en-US')}`

export function spendLine(s: ProjectSpend): string {
  if (!s.dayCap && !s.monthCap) return s.daySpent || s.monthSpent ? `${money(s.monthSpent)} this month, no paid cap` : 'No paid cap: free tier only'
  return `${money(s.daySpent)} of ${money(s.dayCap)} today · ${money(s.monthSpent)} of ${money(s.monthCap)} this month`
}

export function spendShare(s: ProjectSpend): number | null {
  const shares = [s.dayCap ? s.daySpent / s.dayCap : null, s.monthCap ? s.monthSpent / s.monthCap : null].filter((x): x is number => x !== null)
  return shares.length ? Math.min(1, Math.max(...shares)) : null
}

export function dueLine(date: string): string {
  const d = new Date(`${date}T12:00:00Z`)
  const days = Math.round((d.getTime() - Date.now()) / 86_400_000)
  const when = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  return `${when} · ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : days > 0 ? `in ${days} days` : `${-days} days ago`}`
}

export function ago(at: string | null): string {
  if (!at) return ''
  const ms = Date.now() - Date.parse(at)
  if (!Number.isFinite(ms)) return ''
  if (ms < 3_600_000) return `${Math.max(1, Math.round(ms / 60_000))} min ago`
  if (ms < 86_400_000) return `${Math.round(ms / 3_600_000)} h ago`
  return new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export const fieldText = <T>(f: Field<T>, show: (v: T) => string): string => ('empty' in f ? f.empty : show(f.value))
