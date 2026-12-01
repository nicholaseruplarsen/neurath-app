import type { CSSProperties } from 'react'
import { updatePersistent, usePersistentState } from '@/data/persist'

export const NAV_COLORS_KEY = 'sidebar.navColors'
export type NavColors = Record<string, string>
export type NavPart = 'icon' | 'text'

export const NAV_SWATCHES: [string, string][] = [
  ['#e5484d', 'Red'],
  ['#f76b15', 'Orange'],
  ['#ffc53d', 'Amber'],
  ['#46a758', 'Green'],
  ['#12a594', 'Teal'],
  ['#3e63dd', 'Blue'],
  ['#8e4ec6', 'Violet'],
  ['#d6409f', 'Pink']
]

export const useNavColorMap = () => usePersistentState<NavColors>(NAV_COLORS_KEY, {})[0]

export function useNavColors(): (route: string) => CSSProperties | undefined {
  const colors = useNavColorMap()
  return (route) => {
    const icon = colors[`${route}:icon`]
    const text = colors[`${route}:text`]
    if (!icon && !text) return undefined
    return { ...(icon ? { '--nav-icon': icon } : {}), ...(text ? { '--nav-text': text } : {}) } as CSSProperties
  }
}

export function previewNavColor(route: string, part: NavPart, color: string | null): void {
  const el = document.querySelector<HTMLElement>(`.nav-item[data-route="${CSS.escape(route)}"]`)
  if (!el) return
  if (color) el.style.setProperty(`--nav-${part}-p`, color)
  else el.style.removeProperty(`--nav-${part}-p`)
}

export function saveNavColor(route: string, part: NavPart, color: string | null): void {
  updatePersistent<NavColors>(NAV_COLORS_KEY, {}, (c) => {
    const next = { ...c }
    if (color) next[`${route}:${part}`] = color
    else delete next[`${route}:${part}`]
    return next
  })
}
