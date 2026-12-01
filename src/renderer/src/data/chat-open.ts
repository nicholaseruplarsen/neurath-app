import type { ChatSummary } from '../../../shared/agent'
import { goHome } from './home'
import { moduleCopy } from './module-copy'
import { polledLast } from './polled'
import { hoverPreload, preloadChat, warmProfile, type HoverPreload } from './preload'
import { requestOpenChat } from './requests'
import { sessionHash, type Provider } from './sessions'
import { harnessChatId } from './chat-target'
import { mountPrefetch, sidePaneChat, transcriptChat } from './chat-mount'
import { loadPersistent } from './persist'

const MARKED = '[data-chat-open]'
const LINK = /^#\/session\/claude-code\/([^/?#]+)$/

export function chatHref(id: string): string {
  return sessionHash({ provider: 'claude-code', id })
}

export type ChatOpenProps = HoverPreload & { 'data-chat-open'?: string }

export function chatOpenProps(id: string | null | undefined): ChatOpenProps {
  return { ...hoverPreload(id), 'data-chat-open': id || undefined }
}

const knownChat = (provider: string, id: string): string | null => harnessChatId(polledLast<ChatSummary[]>('agent.chats'), provider, id)

export function openingChat(id: string | null | undefined): void {
  void preloadChat(id && (knownChat('claude-code', id) ?? id))
}

export function mountingChat(last: string | null, fixed: string | null | undefined, centre: string | null): string | null {
  const id = transcriptChat(fixed, centre)
  const start = mountPrefetch(last, id)
  if (start) openingChat(start)
  return id
}

export function sidePaneOpenProps(selectedKey: string, open: boolean, warm?: () => unknown): { onPointerDown: () => void } {
  return {
    onPointerDown: () => {
      if (open) return
      void warm?.()
      openingChat(sidePaneChat(open, loadPersistent<string | null>(selectedKey, null)))
    }
  }
}

export function openSession(s: { provider: Provider; id: string }): void {
  const chat = knownChat(s.provider, s.id)
  if (chat) return openChat(chat)
  if (s.provider === 'claude-code') openingChat(s.id)
  window.location.hash = sessionHash(s).slice(1)
}

export function openChat(id: string): void {
  openingChat(id)
  requestOpenChat(id)
  goHome()
}

function linkChat(el: Element | null): string | null {
  const m = el?.getAttribute('href')?.match(LINK)
  if (!m) return null
  try {
    return decodeURIComponent(m[1])
  } catch {
    return null
  }
}

function chatOf(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null
  const el = target.closest<HTMLElement>(`${MARKED}, a[href^="#/session/claude-code/"]`)
  if (!el) return null
  return el.dataset.chatOpen || linkChat(el)
}

const onProfile = () => window.location.hash.startsWith('#/agent/')

function opening(target: EventTarget | null): void {
  const id = chatOf(target)
  if (!id) return
  if (onProfile() && target instanceof Element && target.closest('.ib-row, .ib-chip')) warmProfile(id)
  else openingChat(id)
}

function onDown(e: PointerEvent): void {
  if (e.button !== 2) opening(e.target)
}

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Enter' || e.key === ' ') opening(e.target)
}

function onClick(e: MouseEvent): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  const id = linkChat(e.target instanceof Element ? e.target.closest('a[href]') : null)
  if (!id) return
  const chat = knownChat('claude-code', id)
  if (!chat) return
  e.preventDefault()
  openChat(chat)
}

function onRequest(e: Event): void {
  if (e instanceof CustomEvent && typeof e.detail === 'string') openingChat(e.detail)
}

document.addEventListener('pointerdown', onDown, { capture: true, passive: true })
document.addEventListener('keydown', onKey, { capture: true })
document.addEventListener('click', onClick)
window.addEventListener('neurath:open-chat', onRequest)
moduleCopy('chat-open').onReplace(() => {
  document.removeEventListener('pointerdown', onDown, { capture: true })
  document.removeEventListener('keydown', onKey, { capture: true })
  document.removeEventListener('click', onClick)
  window.removeEventListener('neurath:open-chat', onRequest)
})
