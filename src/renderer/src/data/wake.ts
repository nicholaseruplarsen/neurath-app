const SPREAD_MS = 5000
const STEP_MS = 120
const HEAVY_STEP_MS = 400
const HEAVY_CAP_MS = 5000

let wokeAt = performance.now()
let light = 0
let heavy = 0
let painted = false
let heavyTimer: ReturnType<typeof setTimeout> | null = null
const heavyWaiting = new Set<() => void>()

function releaseHeavy(): void {
  if (painted) return
  painted = true
  if (heavyTimer) clearTimeout(heavyTimer)
  heavyTimer = null
  const all = [...heavyWaiting]
  heavyWaiting.clear()
  for (const f of all) f()
}

function wake(): void {
  wokeAt = performance.now()
  light = 0
  heavy = 0
  painted = false
  if (heavyTimer) clearTimeout(heavyTimer)
  heavyTimer = setTimeout(releaseHeavy, HEAVY_CAP_MS)
}
wake()

const input = () => {
  if (painted) return
  requestAnimationFrame(() => setTimeout(releaseHeavy, 0))
}
window.addEventListener('pointerdown', input, true)
window.addEventListener('keydown', input, true)
document.addEventListener('visibilitychange', () => !document.hidden && wake())
window.addEventListener('focus', wake)

export const waking = (): boolean => performance.now() - wokeAt < SPREAD_MS

export function afterWake(fn: () => void, isHeavy: boolean): () => void {
  if (!waking() && (!isHeavy || painted)) {
    fn()
    return () => undefined
  }
  let timer: ReturnType<typeof setTimeout> | null = null
  let gone = false
  const go = () => {
    if (gone) return
    const at = isHeavy ? (heavy++ * HEAVY_STEP_MS) % SPREAD_MS : (light++ * STEP_MS) % SPREAD_MS
    timer = setTimeout(() => !gone && fn(), at)
  }
  if (isHeavy && !painted) heavyWaiting.add(go)
  else go()
  return () => {
    gone = true
    heavyWaiting.delete(go)
    if (timer) clearTimeout(timer)
  }
}

export const heavyPoll = (key: string): boolean => /^(graph|chat-status|repo\.graph)(:|$)/.test(key)
