import { useEffect, useState, type RefObject } from 'react'

export const PANE_PROFILE_EVENT = 'neurath:pane-profile'

export function paneOf(from: Element | null | undefined): HTMLElement | null {
  return (from?.closest('.hxl-chat') as HTMLElement | null) ?? null
}

export function centrePane(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.hxl-main .hxl-chat, .screen .hxl-chat')
}

export function showInPane(pane: HTMLElement, id: string | null, keepOpen = false): void {
  pane.dispatchEvent(new CustomEvent(PANE_PROFILE_EVENT, { detail: keepOpen ? { id } : id }))
}

export function centreProfileOpen(): HTMLElement | null {
  const pane = centrePane()
  return pane?.querySelector('.hxl-pane-profile') ? pane : null
}

export function usePaneProfile(pane: RefObject<HTMLElement | null>): [string | null, (id: string | null) => void] {
  const [id, setId] = useState<string | null>(null)
  useEffect(() => {
    const el = pane.current
    if (!el) return
    const on = (e: Event) => {
      e.stopPropagation()
      const d = (e as CustomEvent<string | null | { id: string }>).detail
      if (d && typeof d === 'object') return setId(d.id)
      setId((cur) => (d === cur ? null : d))
    }
    el.addEventListener(PANE_PROFILE_EVENT, on)
    return () => el.removeEventListener(PANE_PROFILE_EVENT, on)
  }, [pane])
  return [id, setId]
}
