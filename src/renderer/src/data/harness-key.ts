import { useEffect } from 'react'
import { loadPersistent } from './persist'
import { FLOAT_INITIAL, FLOAT_KEY, harnessTarget, openFloatingChat, type FloatState } from './floating-chat'
import { useCentre } from './agent-view'
import { useCoordinators } from './tasks'
import { usePolled } from './polled'
import { loadChats } from './chats'
import { CHATS_POLL_MS } from './poll-plan'
import { warmTeamKey } from './team'

export const HARNESS_KEY_EVENT = 'neurath:harness-chat-key'
export const FRAME_KEY_MESSAGE = 'neurath-harness-key'
const COMPOSER_WAIT_MS = 30_000

export const isHarnessKey = (e: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'key'>): boolean =>
  (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'j'

const onHarnessScreen = () => /^#\/?(harness)?$/.test(window.location.hash.split('?')[0])

const visible = (el: Element) => el.checkVisibility?.() ?? true
const composerIn = (root: ParentNode | null): HTMLTextAreaElement | undefined =>
  [...(root?.querySelectorAll<HTMLTextAreaElement>('.hxl-composer textarea, .float-composer textarea') ?? [])].find((t) => visible(t) && !t.disabled)

const caretIn = (t: HTMLTextAreaElement) => {
  t.focus({ preventScroll: true })
  t.setSelectionRange(t.value.length, t.value.length)
}

let watching: (() => void) | null = null
export function focusComposerOnceMounted(root: () => ParentNode | null): void {
  watching?.()
  const now = composerIn(root())
  if (now) return caretIn(now)
  const from = document.activeElement
  let frame = 0
  const stop = () => {
    watch.disconnect()
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    if (watching === stop) watching = null
  }
  const look = () => {
    frame = 0
    if (document.activeElement !== from && document.activeElement !== document.body) return stop()
    const t = composerIn(root())
    if (!t) return
    stop()
    caretIn(t)
  }
  const watch = new MutationObserver(() => {
    if (!frame) frame = requestAnimationFrame(look)
  })
  watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'class'] })
  const timer = setTimeout(stop, COMPOSER_WAIT_MS)
  watching = stop
}

const floatState = () => loadPersistent<FloatState>(FLOAT_KEY, FLOAT_INITIAL)
export const harnessChatShown = (s: FloatState = floatState()): boolean => s.open && !s.minimized && !!s.harness && !s.task
let centreIsHarness = true
let harnessId: string | null = null
export function useCentreIsHarness(): boolean {
  const centre = useCentre()
  const coordinators = useCoordinators()
  const { value: chats } = usePolled('agent.chats', loadChats, CHATS_POLL_MS)
  const home = harnessTarget(coordinators ?? null, chats)
  const is = !centre || !home || centre === home.id || chats?.find((c) => c.id === home.id)?.transcriptId === centre
  useEffect(() => {
    centreIsHarness = is
    harnessId = home?.id ?? null
  }, [is, home?.id])
  return is
}
const harnessScreenOwnsChat = () => onHarnessScreen() && centreIsHarness && !floatState().pinned
const shownComposerRoot = () => (harnessScreenOwnsChat() ? document.querySelector('main') : document.querySelector('.float-card'))

export function setHarnessChat(open?: boolean): { open: boolean } {
  if (open === undefined || open !== harnessChatShown()) toggleHarnessChat(true)
  else if (open) focusComposerOnceMounted(shownComposerRoot)
  return { open: harnessChatShown() }
}

let last = 0
let cameFrom: HTMLElement | null = null
export function toggleHarnessChat(force: unknown = false): void {
  const now = Date.now()
  if (force !== true && now - last < 300) return
  last = now
  const closing = harnessChatShown()
  if (harnessScreenOwnsChat()) return focusComposerOnceMounted(() => document.querySelector('main'))
  const at = document.activeElement
  if (!closing && at instanceof HTMLElement && at !== document.body && !at.closest('.float-chat')) cameFrom = at
  openFloatingChat()
  if (closing) returnFocus()
  else focusComposerOnceMounted(() => document.querySelector('.float-card'))
}

export function returnFocus(): void {
  const to = cameFrom
  cameFrom = null
  if (to?.isConnected && visible(to)) to.focus({ preventScroll: true })
}

export function useHarnessKey(on: boolean): void {
  useEffect(() => {
    if (!on) return
    const key = (e: KeyboardEvent) => {
      if (!isHarnessKey(e) || e.repeat) return
      warmTeamKey(harnessId)
      e.preventDefault()
      e.stopPropagation()
      toggleHarnessChat()
    }
    const message = (e: MessageEvent) => {
      if ((e.data as { type?: string } | null)?.type === FRAME_KEY_MESSAGE) toggleHarnessChat()
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('message', message)
    window.addEventListener(HARNESS_KEY_EVENT, toggleHarnessChat)
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('message', message)
      window.removeEventListener(HARNESS_KEY_EVENT, toggleHarnessChat)
    }
  }, [on])
}
