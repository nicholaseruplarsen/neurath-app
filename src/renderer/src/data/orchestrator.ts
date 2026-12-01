import { usePolled } from './polled'
import type { Orchestrator } from '../../../shared/venture'
import type { SessionSummary } from '../../../shared/sessions'

export function useOrchestrator() {
  return usePolled<Orchestrator | null>('venture.orchestrator', () => window.neurath.call<Orchestrator | null>('venture.orchestrator'), 10_000)
}

export function inWorkspace(root: string): (cwd: string | null) => boolean {
  return (cwd) => !!cwd && !!root && (cwd === root || cwd.startsWith(`${root}/`))
}

export const SESSIONS_PER_CHAT = 3

export function ownedBy(m: Orchestrator['members'][number], root: string): (s: SessionSummary) => boolean {
  const repo = m.repo ? `${root}/${m.repo}` : null
  return (s) => m.tasks.includes(s.id) || (!!repo && !!s.cwd && (s.cwd === repo || s.cwd.startsWith(`${repo}/`) || s.cwd.startsWith(`${repo}-tasks`)))
}
