import { createRequire } from 'node:module'
import { join } from 'node:path'

interface Scope {
  disposers: (() => void)[]
}

interface Loaded {
  exports: Record<PropertyKey, unknown>
  scope: Scope
}

const loaded = new Map<string, Loaded>()
const load = createRequire(__filename)

function bring(name: string): Loaded {
  const file = join(__dirname, 'hot', `${name}.js`)
  delete load.cache[file]
  const scope: Scope = { disposers: [] }
  const g = globalThis as { __neurathHotScope?: Scope }
  g.__neurathHotScope = scope
  try {
    return { exports: load(file), scope }
  } catch (e) {
    dispose({ exports: {}, scope })
    throw e
  } finally {
    delete g.__neurathHotScope
  }
}

function dispose(m: Loaded): void {
  const own = m.exports.dispose
  for (const d of [...m.scope.disposers, ...(typeof own === 'function' ? [own as () => void] : [])]) {
    try {
      d()
    } catch (e) {
      console.error('hot swap: dispose:', e)
    }
  }
}

export function hotModule(name: string): object {
  loaded.set(name, bring(name))
  const now = () => loaded.get(name)!.exports
  return new Proxy(
    {},
    {
      get: (_, k) => now()[k],
      has: (_, k) => k in now(),
      ownKeys: () => Reflect.ownKeys(now()),
      getOwnPropertyDescriptor: (_, k) => {
        const d = Reflect.getOwnPropertyDescriptor(now(), k)
        return d && { ...d, configurable: true }
      }
    }
  )
}

export function swapHot(names: string[]): { swapped: string[]; ms: number } {
  const t = performance.now()
  if (!Array.isArray(names) || !names.length) throw new Error('hot.swap takes the names of modules to swap')
  for (const n of names) if (!loaded.has(String(n))) throw new Error(`${n} isn’t swapped in this backend`)
  const fresh: [string, Loaded][] = []
  try {
    for (const n of names) fresh.push([n, bring(n)])
  } catch (e) {
    for (const [, m] of fresh) dispose(m)
    throw e
  }
  for (const [n, m] of fresh) {
    dispose(loaded.get(n)!)
    loaded.set(n, m)
  }
  return { swapped: names, ms: Math.round(performance.now() - t) }
}
