export const methodNames = (source: string): string[] => [...source.matchAll(/^\s*'([\w.]+)'\s*:/gm)].map((m) => m[1])

export function addedMethods(before: readonly string[] | null, after: readonly string[]): string[] {
  if (!before?.length) return []
  const had = new Set(before)
  return after.filter((m) => !had.has(m))
}
