import { inAgentAction } from './history-log'
import { journalMark } from './journal'

const INPUT_MS = 3000
const SEND_CHECK_STUB = 'send-check-stub'
let lastInput = 0
const LOAD_MS = 8000
let loadOpenUsed = false
const mark = (e: Event) => {
  if (e.isTrusted) lastInput = performance.now()
}
if (typeof window !== 'undefined') {
  for (const t of ['pointerdown', 'keydown', 'click']) window.addEventListener(t, mark, { capture: true, passive: true })
}

export function maySwitchChat(to: string, from: string | null | undefined, why: string): boolean {
  if (to === from || to === SEND_CHECK_STUB) return true
  if (!loadOpenUsed && performance.now() < LOAD_MS) {
    loadOpenUsed = true
    return true
  }
  if (inAgentAction() || performance.now() - lastInput < INPUT_MS) return true
  journalMark({ t: Date.now(), k: 'h', a: 'switch-refused', ch: to, m: `Refused to switch ${from ?? 'the pane'} to chat ${to} (${why}): no input of his and no logged ui.* call` } as never)
  console.warn('[switch-guard] refused', why, from, '→', to)
  return false
}
