import { everyVisible } from './visible'

export const STILL_AFTER_MS = 30_000

export function isStill(s: { hidden: boolean; focused: boolean; lastInput: number; now: number }): boolean {
  return s.hidden || (!s.focused && s.now - s.lastInput > STILL_AFTER_MS)
}

let lastInput = Date.now()

function apply(): void {
  const root = document.documentElement
  if (isStill({ hidden: document.hidden, focused: document.hasFocus(), lastInput, now: Date.now() })) root.dataset.still = ''
  else delete root.dataset.still
}

const input = (): void => {
  lastInput = Date.now()
  if ('still' in document.documentElement.dataset) apply()
}

for (const kind of ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const) window.addEventListener(kind, input, { capture: true, passive: true })
window.addEventListener('focus', apply)
window.addEventListener('blur', apply)
document.addEventListener('visibilitychange', apply)
everyVisible(apply, 10_000)
apply()
