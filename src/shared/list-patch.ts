export type ListPart = [number, number] | { new: unknown }
export interface ListPatch {
  n: number
  parts: ListPart[]
}

export function listPatch(baseIndex: Map<string, number>, itemKeys: string[], items: unknown[]): ListPatch {
  const parts: ListPart[] = []
  let run: [number, number] | null = null
  itemKeys.forEach((itemKey, i) => {
    const at = baseIndex.get(itemKey)
    if (at === undefined) {
      run = null
      parts.push({ new: items[i] })
    } else if (run && run[0] + run[1] === at) run[1]++
    else parts.push((run = [at, 1]))
  })
  return { n: itemKeys.length, parts }
}

export function applyListPatch(base: unknown, patch: ListPatch): unknown[] | null {
  if (!Array.isArray(base) || !patch || !Array.isArray(patch.parts)) return null
  const out: unknown[] = []
  for (const p of patch.parts) {
    if (Array.isArray(p)) {
      const [start, len] = p
      if (start < 0 || start + len > base.length) return null
      for (let i = start; i < start + len; i++) out.push(base[i])
    } else out.push(p.new)
  }
  return out.length === patch.n ? out : null
}
