import { afterWake } from './wake'

const UNFOCUSED_SLOWER = 4
const UNFOCUSED_CAP_MS = 15_000
const IDLE_AFTER_MS = 60_000
const IDLE_SLOWER = 4
const IDLE_CAP_MS = 20_000
const AWAY_AFTER_MS = 5 * 60_000
const AWAY_SLOWER = 8
const AWAY_CAP_MS = 30_000
const SLOWS_FROM_MS = 1000

let lastInput = Date.now()
const onInput = new Set<() => void>()
const input = (): void => {
  const was = lastInput
  lastInput = Date.now()
  if (lastInput - was > IDLE_AFTER_MS) for (const f of [...onInput]) f()
}
for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'])
  window.addEventListener(type, input, { capture: true, passive: true })

export const idleForMs = (): number => Date.now() - lastInput

export function onInputAfterIdle(f: () => void): () => void {
  onInput.add(f)
  return () => void onInput.delete(f)
}

export function paceMs(ms: number, keepPace = false): number {
  const steady = keepPace || ms < SLOWS_FROM_MS
  if (document.hasFocus() && (steady || idleForMs() < AWAY_AFTER_MS)) return steady || idleForMs() < IDLE_AFTER_MS ? ms : Math.max(ms, Math.min(ms * IDLE_SLOWER, IDLE_CAP_MS))
  const unfocused = Math.max(ms, Math.min(ms * UNFOCUSED_SLOWER, UNFOCUSED_CAP_MS))
  return steady || idleForMs() < AWAY_AFTER_MS ? unfocused : Math.max(unfocused, Math.min(ms * AWAY_SLOWER, AWAY_CAP_MS))
}

export function everyVisible(fn: () => void, ms: number, heavy = false, keepPace = false, pace: (ms: number) => number = (m) => paceMs(m, keepPace)): () => void {
  let last = Date.now()
  let timer: ReturnType<typeof setTimeout> | null = null
  let resuming: (() => void) | null = null
  let stopped = false
  const plan = () => {
    if (timer) clearTimeout(timer)
    timer = null
    if (stopped || resuming || document.hidden) return
    timer = setTimeout(() => {
      timer = null
      if (!document.hidden) run()
    }, Math.max(0, pace(ms) - (Date.now() - last)))
  }
  const run = () => {
    resuming = null
    last = Date.now()
    fn()
    plan()
  }
  const shown = () => {
    if (stopped || document.hidden || resuming) return
    if (Date.now() - last < pace(ms)) return plan()
    if (timer) clearTimeout(timer)
    timer = null
    let ran = false
    const cancel = afterWake(() => {
      ran = true
      run()
    }, heavy)
    if (!ran) resuming = cancel
  }
  plan()
  document.addEventListener('visibilitychange', shown)
  window.addEventListener('focus', shown)
  const offInput = onInputAfterIdle(shown)
  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
    resuming?.()
    offInput()
    document.removeEventListener('visibilitychange', shown)
    window.removeEventListener('focus', shown)
  }
}
