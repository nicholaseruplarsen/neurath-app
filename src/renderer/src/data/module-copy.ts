type Kept = Record<string, unknown>
type Stop = (kept: Kept) => void
interface Entry {
  kept: Kept
  stops: Stop[]
  copies: number
}

const G = window as unknown as { __neurathModuleCopies?: Map<string, Entry> }
const modules = (G.__neurathModuleCopies ??= new Map())

export interface ModuleCopy {
  has(key: string): boolean
  keep<T>(key: string, fresh: () => T): T
  onReplace(stop: Stop): void
}

export function moduleCopy(name: string): ModuleCopy {
  let entry = modules.get(name)
  if (!entry) modules.set(name, (entry = { kept: {}, stops: [], copies: 0 }))
  const stops = entry.stops
  entry.stops = []
  for (const stop of stops)
    try {
      stop(entry.kept)
    } catch (e) {
      console.warn(`[neurath] stopping the previous copy of ${name}:`, e)
    }
  entry.copies++
  const mine = entry
  return {
    has: (key) => key in mine.kept,
    keep: <T,>(key: string, fresh: () => T): T => (key in mine.kept ? mine.kept[key] : (mine.kept[key] = fresh())) as T,
    onReplace: (stop) => void mine.stops.push(stop)
  }
}

export const moduleCopies = (): Record<string, number> => Object.fromEntries([...modules].map(([name, e]) => [name, e.copies]))
