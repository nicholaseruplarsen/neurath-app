import { usePolled } from './polled'

export function useScopedOrchestrator(scope: 'research' | 'compute') {
  return usePolled<{ id: string; name?: string } | null>(`${scope}.orchestrator`, () => window.neurath.call<{ id: string; name?: string } | null>(`${scope}.orchestrator`), 30_000)
}
