import { moduleCopy } from './module-copy'

const OPENING_MS = 1500

const copy = moduleCopy('opening')
const state = copy.keep('state', () => ({ until: 0 }))

export function markOpening(): void {
  state.until = performance.now() + OPENING_MS
}

export const opening = (): boolean => performance.now() < state.until
export const openingLeft = (): number => Math.max(0, state.until - performance.now())

window.addEventListener('hashchange', markOpening)
window.addEventListener('neurath:open-chat', markOpening)
copy.onReplace(() => {
  window.removeEventListener('hashchange', markOpening)
  window.removeEventListener('neurath:open-chat', markOpening)
})
