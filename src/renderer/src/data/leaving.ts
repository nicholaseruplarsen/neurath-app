import { useEffect, useRef, useState } from 'react'

export function useLeaving<T extends { id: string }>(list: T[], ms = 250): { item: T; leaving: boolean }[] {
  const prev = useRef<T[]>(list)
  const [gone, setGone] = useState<{ item: T; at: number; index: number }[]>([])
  const ids = list.map((x) => x.id).join(' ')
  useEffect(() => {
    const now = new Set(list.map((x) => x.id))
    const left = prev.current.flatMap((item, index) => (now.has(item.id) ? [] : [{ item, at: Date.now(), index }]))
    prev.current = list
    setGone((g) => [...g.filter((x) => !now.has(x.item.id)), ...left])
    if (!left.length) return
    const t = setTimeout(() => setGone((g) => g.filter((x) => Date.now() - x.at < ms)), ms + 20)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids])
  const out = list.map((item) => ({ item, leaving: false }))
  for (const g of [...gone].sort((a, b) => a.index - b.index)) if (!list.some((x) => x.id === g.item.id)) out.splice(Math.min(g.index, out.length), 0, { item: g.item, leaving: true })
  return out
}
