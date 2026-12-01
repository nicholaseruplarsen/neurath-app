export interface ChainTask {
  id: string
  coordinator: string
  title: string
  brief: string
  createdAt: string
}

const LINK = /^This (?:is a follow-up to an earlier task|continues the task), “[^”]*” \(([0-9a-f]{8})\)/

export function rolloverChains(tasks: ChainTask[]): Map<string, string[]> {
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    let r = x
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!
    return r
  }
  const join = (a: string, b: string) => {
    const x = find(a)
    const y = find(b)
    if (x !== y) parent.set(x, y)
  }
  const byShort = new Map(tasks.map((t) => [t.id.slice(0, 8), t.id]))
  const byTitle = new Map<string, string>()
  for (const t of tasks) {
    parent.set(t.id, parent.get(t.id) ?? t.id)
    const from = LINK.exec(t.brief)?.[1]
    const old = from ? byShort.get(from) : undefined
    if (old) join(t.id, old)
    const key = `${t.coordinator}\n${t.title.trim()}`
    const same = byTitle.get(key)
    if (same && t.title.trim()) join(t.id, same)
    else byTitle.set(key, t.id)
  }
  const groups = new Map<string, ChainTask[]>()
  for (const t of tasks) {
    const r = find(t.id)
    groups.set(r, [...(groups.get(r) ?? []), t])
  }
  const out = new Map<string, string[]>()
  for (const g of groups.values()) {
    if (g.length < 2) continue
    const ids = [...g].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((t) => t.id)
    for (const id of ids) out.set(id, ids)
  }
  return out
}
