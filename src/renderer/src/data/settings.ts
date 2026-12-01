import { useCallback, useEffect } from 'react'
import { usePolled } from '@/data/polled'
import { usePersistentState } from '@/data/persist'
import type { AppSettings, AppSettingsView } from '../../../shared/settings'

export const SETTINGS_EVENT = 'neurath:settings'
export const SETTINGS_SECTION_KEY = 'settings.section'

export const SETTINGS_SECTIONS = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'typing', label: 'Typing' },
  { id: 'agents', label: 'Agents' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'speed', label: 'Speed' },
  { id: 'links', label: 'Links' }
] as const
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]['id']

export function openSettings(): void {
  window.dispatchEvent(new CustomEvent(SETTINGS_EVENT))
}

export const TEXT_SIZE_KEY = 'appearance.textSize'
export const TEXT_SIZES = [
  { px: 13, label: 'Small' },
  { px: 14, label: 'Default' },
  { px: 15, label: 'Large' },
  { px: 16, label: 'Larger' }
]

export function useTextSize(): void {
  const [px] = usePersistentState(TEXT_SIZE_KEY, 14)
  useEffect(() => {
    const ok = TEXT_SIZES.some((s) => s.px === px)
    document.documentElement.style.setProperty('--message-size', `${ok ? px : 14}px`)
  }, [px])
}

const load = () => window.neurath.call<AppSettingsView>('settings.view')

export function useAppSettings(open: boolean): {
  view: AppSettingsView | null
  error: string | null
  reload: () => Promise<void>
  set: (patch: Partial<AppSettings>) => Promise<void>
  setCoordinator: (patch: { workerModel?: string | null; maxRunning?: number; workerEffort?: 'low' | 'medium'; codeMode?: boolean }) => Promise<void>
} {
  const { value, error, reload } = usePolled('settings.view', load, open ? 5000 : 10 * 60_000)
  const { reload: reloadGet } = usePolled('settings.get', () => window.neurath.call<AppSettings>('settings.get'), 30_000)
  const set = useCallback(
    async (patch: Partial<AppSettings>) => {
      await window.neurath.call('settings.set', patch)
      await reload()
      void reloadGet()
    },
    [reload, reloadGet]
  )
  const setCoordinator = useCallback(
    async (patch: { workerModel?: string | null; maxRunning?: number; workerEffort?: 'low' | 'medium'; codeMode?: boolean }) => {
      await window.neurath.call('coordinator.setSettings', patch)
      await reload()
    },
    [reload]
  )
  return { view: value, error, reload, set, setCoordinator }
}

export { READY_RULE as BANNERS_HINT } from '../../../shared/chat-ready'

export function useBannersOn(): boolean {
  const { value } = usePolled('settings.get', () => window.neurath.call<AppSettings>('settings.get'), 30_000)
  return value?.banners ?? true
}
