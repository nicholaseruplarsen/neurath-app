import { readFileSync, statSync } from 'node:fs'

const cache = new Map<string, { key: string; value: unknown }>()

export function statKey(file: string): string | null {
  try {
    const st = statSync(file)
    return `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}`
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

export function readJsonCached<T>(file: string, parse: (text: string) => T, missing: T): T {
  const key = statKey(file)
  if (key === null) {
    cache.delete(file)
    return missing
  }
  const hit = cache.get(file)
  if (hit?.key === key) return hit.value as T
  const value = parse(readFileSync(file, 'utf8'))
  cache.set(file, { key, value })
  return value
}
