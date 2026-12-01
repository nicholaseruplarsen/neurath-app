
export type Counts = Record<string, [number, number]>

export interface BashTally {
  days: Record<string, { p: Counts; x: Counts }>
  pending: Record<string, [string, string, string]>
}

export interface BashRow {
  cmd: string
  calls: number
  failures: number
  share: number
}

export interface BashTop {
  calls: number
  failures: number
  prefixes: BashRow[]
  exact: BashRow[]
}

export const newBashTally = (): BashTally => ({ days: {}, pending: {} })

const CD = /^\s*cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*/
const EXACT_CHARS = 120
const PREFIX_CHARS = 60

export function bashPrefix(cmd: string): string {
  const w = cmd.replace(CD, '').trim().split(/\s+/).filter(Boolean)
  const three = (w[0] === 'npm' && w[1] === 'run') || (w[0] === 'git' && w[1] === '-C')
  return w.slice(0, three ? 3 : 2).join(' ').slice(0, PREFIX_CHARS)
}

export const exactKey = (cmd: string): string => cmd.trim().slice(0, EXACT_CHARS)

export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

const bump = (c: Counts, k: string, fail: number) => {
  const r = (c[k] ??= [0, 0])
  r[0] += 1 - fail
  r[1] += fail
}

export function bashCall(t: BashTally, id: string, cmd: string, at: number): void {
  const day = dayOf(at)
  const d = (t.days[day] ??= { p: {}, x: {} })
  const p = bashPrefix(cmd)
  const x = exactKey(cmd)
  bump(d.p, p, 0)
  bump(d.x, x, 0)
  if (id) t.pending[id] = [day, p, x]
}

export function bashResult(t: BashTally, id: string, isError: boolean): void {
  const p = t.pending[id]
  if (!p) return
  delete t.pending[id]
  if (!isError) return
  const d = t.days[p[0]]
  if (!d) return
  d.p[p[1]][1]++
  d.x[p[2]][1]++
}

export function bashLine(t: BashTally, o: any): void {
  const content = o?.message?.content
  if (!Array.isArray(content)) return
  if (o.type === 'assistant') {
    const at = o.timestamp ? Date.parse(o.timestamp) : NaN
    if (Number.isNaN(at)) return
    for (const b of content) if (b?.type === 'tool_use' && b.name === 'Bash') bashCall(t, b.id, String(b.input?.command ?? ''), at)
  } else if (o.type === 'user') for (const b of content) if (b?.type === 'tool_result' && b.tool_use_id) bashResult(t, b.tool_use_id, b.is_error === true)
}

export function topBash(tallies: BashTally[], fromDay = '', n = 25): BashTop {
  const p = new Map<string, [number, number]>()
  const x = new Map<string, [number, number]>()
  let calls = 0
  let failures = 0
  for (const t of tallies)
    for (const [day, d] of Object.entries(t.days)) {
      if (day < fromDay) continue
      for (const [k, [c, f]] of Object.entries(d.p)) {
        const r = p.get(k) ?? [0, 0]
        r[0] += c
        r[1] += f
        p.set(k, r)
        calls += c
        failures += f
      }
      for (const [k, [c, f]] of Object.entries(d.x)) {
        const r = x.get(k) ?? [0, 0]
        r[0] += c
        r[1] += f
        x.set(k, r)
      }
    }
  const rows = (m: Map<string, [number, number]>, min: number) =>
    [...m]
      .filter(([, [c]]) => c >= min)
      .sort((a, b) => b[1][0] - a[1][0] || a[0].localeCompare(b[0]))
      .slice(0, n)
      .map(([cmd, [c, f]]) => ({ cmd, calls: c, failures: f, share: calls ? c / calls : 0 }))
  return { calls, failures, prefixes: rows(p, 1), exact: rows(x, 2) }
}

export type ReadKind = 'grep' | 'sed' | 'read'

const READ_BASH: Record<string, ReadKind> = { grep: 'grep', rg: 'grep', cat: 'read', head: 'read' }

export function readKind(name: string, input: any): ReadKind | null {
  if (name === 'Read') return 'read'
  if (name === 'Grep') return 'grep'
  if (name !== 'Bash') return null
  const w = bashPrefix(String(input?.command ?? '')).split(' ')
  if (w[0] === 'sed') return w[1] === '-n' ? 'sed' : null
  return READ_BASH[w[0]] ?? null
}

export interface ReadChain {
  prev: ReadKind | null
  readOnly: number
  chained: number
  sed: number
  sedAfterGrep: number
}

export const newReadChain = (): ReadChain => ({ prev: null, readOnly: 0, chained: 0, sed: 0, sedAfterGrep: 0 })

export function readStep(c: ReadChain, name: string, input: any): ReadChain {
  const k = readKind(name, input)
  if (!k) return { ...c, prev: null }
  return {
    prev: k,
    readOnly: c.readOnly + 1,
    chained: c.chained + (c.prev ? 1 : 0),
    sed: c.sed + (k === 'sed' ? 1 : 0),
    sedAfterGrep: c.sedAfterGrep + (k === 'sed' && c.prev === 'grep' ? 1 : 0)
  }
}
