import { useEffect, useState, useSyncExternalStore } from 'react'
import { usePersistentState } from './persist'
import { themeCss, type ThemePack } from '../../../shared/themes'

export const THEME_PACK_KEY = 'theme'
const STYLE_ID = 'neurath-theme-pack'

let icons: Record<string, string> = {}
let packError: string | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((on) => on())
const subscribe = (on: () => void) => {
  listeners.add(on)
  return () => void listeners.delete(on)
}

export const useIconOverride = (name: string): string | null => useSyncExternalStore(subscribe, () => icons[name] ?? null)
export const useThemePackError = (): string | null => useSyncExternalStore(subscribe, () => packError)

function apply(pack: ThemePack | null, error: string | null): void {
  let el = document.getElementById(STYLE_ID)
  if (!pack) el?.remove()
  else {
    if (!el) {
      el = document.createElement('style')
      el.id = STYLE_ID
    }
    el.textContent = themeCss(pack)
    document.head.appendChild(el)
  }
  icons = pack?.icons ?? {}
  packError = error ?? (pack?.problems.length ? `Theme pack ${pack.id}: ${pack.problems.join('; ')}` : null)
  notify()
}

export function useThemePack(): void {
  const [id] = usePersistentState(THEME_PACK_KEY, '')
  const [focusCount, setFocusCount] = useState(0)
  useEffect(() => {
    if (!id) return
    const again = () => setFocusCount((n) => n + 1)
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [id])
  useEffect(() => {
    if (!id) return apply(null, null)
    let live = true
    window.neurath.call<ThemePack>('themes.load', id).then(
      (pack) => live && apply(pack, null),
      (e: unknown) => live && apply(null, `Theme pack ${id} didn’t load: ${e instanceof Error ? e.message : String(e)}`)
    )
    return () => {
      live = false
    }
  }, [id, focusCount])
}
