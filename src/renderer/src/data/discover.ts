import type { DiscoverView, ToolState } from '../../../shared/discover'
import { usePolled, type Polled } from './polled'

export type { DiscoverView, ToolState }

export interface DiscoverAnswer {
  view: DiscoverView | null
  missing?: boolean
}

const older = (e: unknown, method: string) => new RegExp(`unknown backend method ${method.replace('.', '\\.')}`, 'i').test(String((e as Error)?.message ?? e))

const loadScan = (fresh = false) =>
  window.neurath.call<DiscoverView | null>('discover.scan', fresh).then(
    (view): DiscoverAnswer => ({ view }),
    (e): DiscoverAnswer => {
      if (older(e, 'discover.scan')) return { view: null, missing: true }
      throw e
    }
  )

export function useDiscover(): Polled<DiscoverAnswer> & { rescan: () => Promise<void> } {
  const polled = usePolled('discover.scan', () => loadScan(), (v) => (v?.missing ? 15_000 : 30_000))
  return { ...polled, rescan: () => loadScan(true).then(() => polled.reload()) }
}

export function useFetchableTools(): Polled<ToolState[]> {
  return usePolled('discover.tools', () => window.neurath.call<ToolState[]>('discover.tools').catch((e) => (older(e, 'discover.tools') ? [] : Promise.reject(e))), 60_000)
}

export const installTool = (name: string): Promise<ToolState> => window.neurath.call<ToolState>('discover.install', name)

export const megabytes = (bytes: number | null): string => (bytes == null ? '' : `${(bytes / 1_000_000).toFixed(1)} MB`)
