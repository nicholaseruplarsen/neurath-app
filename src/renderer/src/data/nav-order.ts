import { usePersistentState } from '@/data/persist'

export const NAV_ORDER_KEY = 'sidebar.navOrder'
export const useNavOrder = () => usePersistentState<string[]>(NAV_ORDER_KEY, [])

export interface NavGroup<T> {
  key: string
  item: T
  children: { key: string; item: T }[]
}

export function groupNav<T>(items: T[], keyOf: (t: T) => string, isChild: (t: T) => boolean): NavGroup<T>[] {
  const out: NavGroup<T>[] = []
  for (const item of items) {
    const last = out[out.length - 1]
    if (isChild(item) && last) last.children.push({ key: keyOf(item), item })
    else out.push({ key: keyOf(item), item, children: [] })
  }
  return out
}

const rank = (saved: string[]) => {
  const at = new Map(saved.map((k, i) => [k, i]))
  return <X extends { key: string }>(list: X[]): X[] =>
    list
      .map((x, i) => ({ x, i, r: at.get(x.key) }))
      .sort((a, b) => (a.r ?? Infinity) - (b.r ?? Infinity) || a.i - b.i)
      .map((e) => e.x)
}

export function applyOrder<T>(groups: NavGroup<T>[], saved: string[]): NavGroup<T>[] {
  const sort = rank(saved)
  return sort(groups).map((g) => ({ ...g, children: sort(g.children) }))
}

export const flatOrder = <T>(groups: NavGroup<T>[]): string[] => groups.flatMap((g) => [g.key, ...g.children.map((c) => c.key)])

export function moveKey<T>(groups: NavGroup<T>[], key: string, to: number): NavGroup<T>[] {
  const shift = <X extends { key: string }>(list: X[]): X[] | null => {
    const from = list.findIndex((x) => x.key === key)
    if (from < 0) return null
    const next = list.filter((_, i) => i !== from)
    next.splice(Math.max(0, Math.min(to, next.length)), 0, list[from])
    return next
  }
  const top = shift(groups)
  if (top) return top
  return groups.map((g) => {
    const kids = shift(g.children)
    return kids ? { ...g, children: kids } : g
  })
}

export function dropIndex(mids: number[], y: number): number {
  let i = 0
  while (i < mids.length && y > mids[i]) i++
  return i
}
