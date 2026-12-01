export const ANCHOR_EVERY_MS = 500

export function firstBelow(count: number, bottomOf: (i: number) => number, top: number): number {
  let lo = 0
  let hi = count
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (bottomOf(mid) > top + 4) hi = mid
    else lo = mid + 1
  }
  return lo
}

export function anchorDue(last: number | undefined, now: number, final: boolean): boolean {
  return final || last === undefined || now - last >= ANCHOR_EVERY_MS
}
