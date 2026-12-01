import { QUOTE_EVENT, replyQuote, type QuoteDetail } from './quote'

export const MESSAGE = '.t-msg:not(.hxl-queued)'
export const MESSAGE_MENU_EVENT = 'neurath:message-menu'

export function openMessageMenu(from: HTMLElement | null): void {
  from?.closest<HTMLElement>(MESSAGE)?.dispatchEvent(new CustomEvent(MESSAGE_MENU_EVENT, { bubbles: true }))
}

export function messageText(message: HTMLElement): string {
  return message.querySelector<HTMLElement>('.message-content')?.innerText ?? message.querySelector<HTMLElement>('.t-msg-body')?.innerText ?? message.innerText
}

export const replyBlocked = (message: HTMLElement): string | undefined => (message.querySelector('.pc-replies') || message.closest('[data-quote]') ? undefined : 'This chat has no message box here')

export function replyToMessage(message: HTMLElement): void {
  const thread = message.querySelector<HTMLButtonElement>('.pc-replies')
  if (thread) return thread.click()
  const index = Number(message.closest<HTMLElement>('[data-index]')?.dataset.index)
  const detail: QuoteDetail = { text: replyQuote(message.dataset.markdown ?? messageText(message)), index: Number.isInteger(index) ? index : undefined, clipped: message.dataset.clipped === 'true', cold: message.dataset.cold === 'true', from: message.dataset.sender || undefined }
  message.dispatchEvent(new CustomEvent(QUOTE_EVENT, { bubbles: true, detail }))
  message.closest('.hxl-chat')?.querySelector<HTMLTextAreaElement>('.hxl-composer textarea')?.focus({ preventScroll: true })
}

export function selectMessageText(message: HTMLElement): void {
  message.classList.add('is-selecting')
  const body = message.querySelector('.t-msg-body') ?? message
  const range = document.createRange()
  range.selectNodeContents(body)
  const sel = document.getSelection()
  sel?.removeAllRanges()
  sel?.addRange(range)
  const done = () => {
    const now = document.getSelection()
    if (now && !now.isCollapsed && message.contains(now.anchorNode)) return
    message.classList.remove('is-selecting')
    document.removeEventListener('selectionchange', done)
  }
  setTimeout(() => document.addEventListener('selectionchange', done), 300)
}

const scrolls = (el: Element): boolean => {
  const y = getComputedStyle(el).overflowY
  return (y === 'auto' || y === 'scroll') && el.scrollHeight > el.clientHeight + 1
}

export function scrollerOf(from: Element | null, stop?: Element | null): HTMLElement | null {
  for (let el = from; el && el !== document.body; el = el.parentElement) {
    if (el instanceof HTMLElement && scrolls(el)) return el
    if (el === stop) break
  }
  return null
}

export function scrollerIn(root: Element | null): HTMLElement | null {
  if (!root) return null
  if (root instanceof HTMLElement && scrolls(root)) return root
  return [...root.querySelectorAll<HTMLElement>('*')].find(scrolls) ?? null
}

const smooth = (): ScrollBehavior => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth')

const TOP_TRIES = 4

export function scrollToTop(el: HTMLElement | null, tries = TOP_TRIES): void {
  if (!el || tries <= 0 || el.scrollTop <= 1) return
  if (el.scrollTop > el.clientHeight * 2) el.scrollTop = el.clientHeight
  el.scrollTo({ top: 0, behavior: smooth() })
  const again = () => {
    window.clearTimeout(timer)
    el.removeEventListener('scrollend', again)
    window.requestAnimationFrame(() => scrollToTop(el, tries - 1))
  }
  const timer = window.setTimeout(again, 900)
  el.addEventListener('scrollend', again)
}

export function scrollPageTop(): void {
  const chat = document.querySelector<HTMLElement>('.ph-stack.is-open .ph-chat .hxl-transcript')
  if (chat) return scrollToTop(chat)
  const list = document.querySelector('.ph-list:not([inert]) .ib-list')
  if (list && (list as HTMLElement).offsetParent) return scrollToTop(scrollerIn(list))
  const main = document.querySelector('.main')
  const mid = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2)
  scrollToTop(scrollerOf(mid) ?? scrollerIn(main))
}
