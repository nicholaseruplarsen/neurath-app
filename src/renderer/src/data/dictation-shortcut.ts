import { moduleCopy } from './module-copy'

export const COMPOSER = '.hxl-composer, .pc-composer, .float-composer'

const visible = (el: HTMLElement) => el.checkVisibility() && el.getClientRects().length > 0

function target(): HTMLButtonElement | null {
  const mics = [...document.querySelectorAll<HTMLButtonElement>('.dictation-mic')].filter(visible)
  const focused = document.activeElement
  return mics.find((m) => m.closest('.dictation-controls')?.querySelector('[aria-label="Cancel dictation"]'))
    ?? mics.find((m) => focused && m.closest(COMPOSER)?.contains(focused))
    ?? mics.find((m) => m.closest('.float-composer'))
    ?? mics[0]
    ?? null
}

function onKey(e: KeyboardEvent) {
  if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'd' || e.repeat || e.isComposing) return
  const mic = target()
  if (!mic) return
  e.preventDefault()
  if (mic.disabled) return
  mic.click()
  mic.closest(COMPOSER)?.querySelector('textarea')?.focus()
}

window.addEventListener('keydown', onKey)
moduleCopy('dictation-shortcut').onReplace(() => window.removeEventListener('keydown', onKey))
