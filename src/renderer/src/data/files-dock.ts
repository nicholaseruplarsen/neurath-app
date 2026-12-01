import { usePersistentState } from './persist'

export const DOCK_KEY = 'files.dockChat'
export const DOCK_SHARE_KEY = 'files.dockShare'

export function useFilesDock(): [string, (id: string) => void] {
  return usePersistentState<string>(DOCK_KEY, '')
}

export function useDockShare(): [number, (s: number) => void] {
  return usePersistentState<number>(DOCK_SHARE_KEY, 0.55)
}
