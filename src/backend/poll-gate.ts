const SLOTS = 3
const HOLD_MS = 250
const HEAVY = new Set(['graph.session', 'sessions.read', 'sessions.card', 'repo.graph'])

export const isPoll = (method: string): boolean => method === 'poll.ifChanged' || method === 'poll.batch' || HEAVY.has(method)

let free = SLOTS
const waiting: (() => void)[] = []

function give(): void {
  const next = waiting.shift()
  if (next) next()
  else free++
}

export async function inPollSlot<T>(run: () => Promise<T>): Promise<T> {
  if (free > 0) free--
  else await new Promise<void>((r) => waiting.push(r))
  let given = false
  const release = () => {
    if (given) return
    given = true
    give()
  }
  const timer = setTimeout(release, HOLD_MS)
  try {
    return await run()
  } finally {
    clearTimeout(timer)
    release()
  }
}
