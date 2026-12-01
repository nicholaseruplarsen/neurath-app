const scope = (globalThis as { __neurathHotScope?: { disposers: (() => void)[] } }).__neurathHotScope
const timers = new Set<NodeJS.Timeout>()
const closers = new Set<() => void>()
const g = { setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval, clearTimeout: globalThis.clearTimeout, clearInterval: globalThis.clearInterval }

scope?.disposers.push(() => {
  for (const t of timers) g.clearTimeout(t)
  timers.clear()
  for (const c of closers) c()
  closers.clear()
})

export function track(close: () => void): () => void {
  closers.add(close)
  return () => closers.delete(close)
}

function timeout(fn: (...a: any[]) => void, ms?: number, ...args: any[]): NodeJS.Timeout {
  const t: NodeJS.Timeout = g.setTimeout((...a: any[]) => {
    timers.delete(t)
    fn(...a)
  }, ms, ...args)
  timers.add(t)
  return t
}

function interval(fn: (...a: any[]) => void, ms?: number, ...args: any[]): NodeJS.Timeout {
  const t = g.setInterval(fn, ms, ...args)
  timers.add(t)
  return t
}

function clear(t: NodeJS.Timeout | string | number | undefined): void {
  if (t && typeof t === 'object') timers.delete(t)
  g.clearTimeout(t)
}

export { timeout as setTimeout, interval as setInterval, clear as clearTimeout, clear as clearInterval }
