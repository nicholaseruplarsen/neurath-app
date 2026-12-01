import { usePolled } from './polled'
import type { WatchdogProblem } from '../../../shared/watchdog'

export type { WatchdogProblem }

export function useWatchdog(): WatchdogProblem[] {
  return usePolled('watchdog.view', () => window.neurath.call<WatchdogProblem[]>('watchdog.view'), 15_000).value ?? []
}
