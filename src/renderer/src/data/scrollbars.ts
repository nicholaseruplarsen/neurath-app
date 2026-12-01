import { moduleCopy } from './module-copy'

const SHOWN_AFTER_MS = 1000
const hide = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>()
const scrolling = new WeakSet<HTMLElement>()

function fadeOut(el: HTMLElement): void {
  scrolling.delete(el)
  el.style.removeProperty('--scrollbar-shown')
}

function showWhileScrolling(e: Event): void {
  const el = e.target === document ? document.documentElement : e.target
  if (!(el instanceof HTMLElement)) return
  if (!scrolling.has(el)) {
    scrolling.add(el)
    el.style.setProperty('--scrollbar-shown', '1')
  }
  clearTimeout(hide.get(el))
  hide.set(el, setTimeout(() => fadeOut(el), SHOWN_AFTER_MS))
}

document.addEventListener('scroll', showWhileScrolling, { capture: true, passive: true })
moduleCopy('scrollbars').onReplace(() => document.removeEventListener('scroll', showWhileScrolling, { capture: true }))
import.meta.hot?.accept()
