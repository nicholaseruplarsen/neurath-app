import { usePolled } from './polled'
import type { SessionSummary } from '../../../shared/sessions'
import type { OverviewMeta } from '../../../backend/overview'
export function useOverviewMeta(s: SessionSummary) {
  return usePolled(`overview:${s.provider}:${s.id}`, () => window.neurath.call<OverviewMeta | null>('sessions.overviewMeta', s.provider, s.id), 15_000)
}
