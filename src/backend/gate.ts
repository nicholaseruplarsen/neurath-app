const MAX_AT_ONCE = Number(process.env.HARNESS_LOG_READS) || 2

let running = 0
const waiting: (() => void)[] = []

const shownWaiting: (() => void)[] = []
let shownRunning = 0

export async function logRead<T>(read: () => Promise<T>, shown = false): Promise<T> {
  if (shown) {
    if (shownRunning >= MAX_AT_ONCE) await new Promise<void>((go) => shownWaiting.push(go))
    shownRunning++
    try {
      return await read()
    } finally {
      shownRunning--
      shownWaiting.shift()?.()
    }
  }
  if (running >= MAX_AT_ONCE) await new Promise<void>((go) => waiting.push(go))
  running++
  try {
    return await read()
  } finally {
    running--
    waiting.shift()?.()
  }
}

const sharing = new Map<string, Promise<unknown>>()

export function shared<T>(key: string, work: () => Promise<T>): Promise<T> {
  const under = sharing.get(key) as Promise<T> | undefined
  if (under) return under
  const p = work().finally(() => sharing.delete(key))
  sharing.set(key, p)
  return p
}
