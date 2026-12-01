import { useEffect, useSyncExternalStore } from 'react'
import { loadPersistent, updatePersistent } from './persist'
import { FLOAT_INITIAL, FLOAT_KEY, closeFloatingChat, openFloatingChat, type FloatState } from './floating-chat'
import { focusComposerOnceMounted, returnFocus } from './harness-key'

export type OrchScope = 'compute' | 'venture' | 'research'

export interface ScreenOrch {
  scope: OrchScope | null
  id: string
  name: string
  docked: boolean
}

export const dockedKey = (scope: OrchScope) => `${scope}.orch.docked`
export const belowOrchKey = (scope: OrchScope) => `${scope}.orch.below`
export const belowShareOrchKey = (scope: OrchScope) => `${scope}.orch.belowShare`
export const orchWidthKey = (scope: OrchScope) => `${scope}.orch.width`

let shown: ScreenOrch | null = null
const listeners = new Set<() => void>()

export function setScreenOrch(o: ScreenOrch | null): void {
  if (JSON.stringify(o) === JSON.stringify(shown)) return
  shown = o
  listeners.forEach((l) => l())
}

export const currentScreenOrch = () => shown

export function useScreenOrch(): ScreenOrch | null {
  return useSyncExternalStore((l) => {
    listeners.add(l)
    return () => void listeners.delete(l)
  }, currentScreenOrch)
}

export const isOrchKey = (e: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'key'>): boolean =>
  (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'u'

const poppedOut = (o: ScreenOrch, s: FloatState = loadPersistent<FloatState>(FLOAT_KEY, FLOAT_INITIAL)) => s.open && !s.minimized && !s.harness && !s.task && s.target?.id === o.id

export function dockOrch(scope: OrchScope, docked: boolean): void {
  updatePersistent<boolean>(dockedKey(scope), false, docked)
}

export function setOrchChat(open?: boolean): { open: boolean; docked: boolean; chat: string } {
  const o = shown
  if (!o) throw new Error('Only the Compute, Venture and Research screens have an orchestrator chat on ⌘U (on Research, Scholar): open one of them first')
  if (o.docked && o.scope) {
    if (open === false) dockOrch(o.scope, false)
    else focusComposerOnceMounted(() => document.querySelector('.screen-orch-side'))
    return { open: open !== false, docked: open !== false, chat: o.id }
  }
  const is = poppedOut(o)
  const want = open ?? !is
  if (want && !is) {
    openFloatingChat({ provider: 'claude-code', id: o.id })
    focusComposerOnceMounted(() => document.querySelector('.float-card'))
  } else if (!want && is) {
    closeFloatingChat()
    returnFocus()
  } else if (want) focusComposerOnceMounted(() => document.querySelector('.float-card'))
  return { open: want, docked: false, chat: o.id }
}

export function useOrchKey(on: boolean): void {
  useEffect(() => {
    if (!on) return
    const key = (e: KeyboardEvent) => {
      if (!isOrchKey(e) || e.repeat || !shown) return
      e.preventDefault()
      e.stopPropagation()
      setOrchChat()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [on])
}
