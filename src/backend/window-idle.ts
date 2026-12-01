const IDLE_AFTER_MS = 60_000
const IDLE_EVERY_MS = 30_000

let lastCall = Date.now()

export function rendererCalled(): void {
  lastCall = Date.now()
}

export function windowIdle(now = Date.now()): boolean {
  return now - lastCall >= IDLE_AFTER_MS
}

export function idleSlowed<A extends unknown[]>(fn: (...args: A) => void, idleMs = IDLE_EVERY_MS): (...args: A) => void {
  let lastRun = 0
  return (...args: A) => {
    const now = Date.now()
    if (windowIdle(now) && now - lastRun < idleMs) return
    lastRun = now
    fn(...args)
  }
}
