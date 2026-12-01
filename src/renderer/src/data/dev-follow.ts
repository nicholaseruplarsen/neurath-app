import type { DevFollow } from '../../../shared/dev-follow'
import { usePolled } from './polled'

export function useDevFollow(): DevFollow | null {
  return usePolled<DevFollow | null>('dev-follow', () => window.neurath.call('preview.devFollow') as Promise<DevFollow | null>, 20_000).value
}
