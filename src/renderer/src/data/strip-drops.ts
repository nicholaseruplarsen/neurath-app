export interface DropCandidate {
  width: number
  inside: number | null
}

export function planDrops(over: number, gap: number, candidates: readonly (DropCandidate | null)[]): number[] {
  const out: number[] = []
  let left = over
  candidates.forEach((c, i) => {
    if (left <= 0 || !c) return
    if (c.inside !== null && out.includes(c.inside)) return
    const savedByDroppedChildren = out.filter((j) => candidates[j]?.inside === i).reduce((s, j) => s + candidates[j]!.width + gap, 0)
    out.push(i)
    left -= c.width + gap - savedByDroppedChildren
  })
  return out
}
