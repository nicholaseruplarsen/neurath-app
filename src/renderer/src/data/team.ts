import type { TeamView } from '../../../shared/team'
import { seedKept, useKeepAnswer } from './kept-answer'
import { backendListPoll, usePolled, warm, type Polled } from './polled'

export const TEAM_KEY = 'team.view'
const loadTeam = () => window.neurath.call<TeamView>('team.view')
const loadSessions = backendListPoll('sessions.list')

seedKept(TEAM_KEY)

export function useTeam(): Polled<TeamView> {
  const polled = usePolled(TEAM_KEY, loadTeam, 30_000)
  useKeepAnswer(TEAM_KEY, polled.value?.ok ? polled.value : null)
  return polled
}

export function warmTeamKey(harness: string | null): void {
  void warm(TEAM_KEY, loadTeam).catch(() => undefined)
  void warm('sessions.list', loadSessions).catch(() => undefined)
  if (harness) void warm(`agent.context:${harness}`, () => window.neurath.call('agent.context', harness, true)).catch(() => undefined)
}
