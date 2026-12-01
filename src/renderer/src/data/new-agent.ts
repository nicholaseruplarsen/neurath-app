import type { InboxRow } from '../../../shared/inbox'
import type { NewAgentSpec } from '../../../shared/group-chat'

export interface Identity {
  name: string
  icon: string | null
  taken: string | null
}

export function namePool(names: string[], rows: InboxRow[]): { name: string; taken: boolean }[] {
  const worn = new Set(rows.filter((r) => !r.archived).map((r) => r.name.toLowerCase()))
  return names.map((name) => ({ name, taken: worn.has(name.toLowerCase()) }))
}

export function identities(pool: { name: string; taken: boolean }[], iconOf: (name: string) => string | null): Identity[] {
  const worn = new Set(pool.filter((p) => p.taken).map((p) => iconOf(p.name)).filter(Boolean))
  const rows = pool.map((p, i) => {
    const icon = iconOf(p.name)
    const taken = p.taken ? `${p.name} is already an open chat` : icon && worn.has(icon) ? `${p.name}’s face is already worn by an open chat` : null
    return { row: { name: p.name, icon, taken }, i }
  })
  const rank = (r: Identity) => (r.icon ? 0 : 1)
  return rows.sort((a, b) => rank(a.row) - rank(b.row) || a.i - b.i).map((r) => r.row)
}

export function folderFor(rows: InboxRow[], like?: string | null): string | null {
  return rows.find((r) => r.id === like)?.cwd ?? rows.find((r) => r.name === 'Harness')?.cwd ?? rows.find((r) => r.cwd)?.cwd ?? null
}

export async function startAgent(spec: NewAgentSpec, cwd: string): Promise<string> {
  return (await window.neurath.call<{ id: string }>('agent.createAgent', spec, cwd)).id
}

export async function startGroup(name: string, cwd: string, members: (string | NewAgentSpec)[]): Promise<string> {
  return (await window.neurath.call<{ id: string }>('groups.create', name, cwd, members)).id
}

export const cleanError = (e: Error) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
