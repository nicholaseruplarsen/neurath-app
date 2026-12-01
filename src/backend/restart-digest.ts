import type { Task } from '../shared/coordinator'
import { signLine } from './signing'

export const RESTART_DIGEST_MS = Number(process.env.HARNESS_RESTART_DIGEST_MS) || 4 * 60_000

export type Cut = { id: string; parent: string; name: string | null; title: string; what: 'stopped' | 'failed' | 'resumed'; state: string }

export interface DigestInput {
  bootAt: number
  running: string[]
  tasks: Task[]
  cutResumedAt: (id: string) => number
  name: (id: string) => string | null
  parentClosed: (id: string) => boolean
}

export function restartCuts(i: DigestInput): Cut[] {
  const was = new Set(i.running)
  const out: Cut[] = []
  for (const t of i.tasks) {
    if (!was.has(t.id) || t.state === 'closed') continue
    const after = t.log.filter((l) => Date.parse(l.at) >= i.bootAt)
    const hit = after.find((l) => /^Its turn (stopped|failed)$/.test(l.why))
    const what = hit ? (hit.why.endsWith('stopped') ? 'stopped' : 'failed') : i.cutResumedAt(t.id) >= i.bootAt ? 'resumed' : null
    if (what) out.push({ id: t.id, parent: t.coordinator, name: i.name(t.id), title: t.title, what, state: t.state })
  }
  return out
}

const DID = { stopped: 'stopped, now', failed: 'failed, now', resumed: 'cut off and resumed by itself, now' }

export function restartDigests(i: DigestInput, at = new Date(i.bootAt)): { to: string; text: string; ids: string[] }[] {
  const by = new Map<string, Cut[]>()
  for (const c of restartCuts(i)) if (!i.parentClosed(c.parent)) by.set(c.parent, [...(by.get(c.parent) ?? []), c])
  const when = at.toISOString().slice(11, 16)
  return [...by].map(([to, cs]) => ({
    to,
    ids: cs.map((c) => c.id),
    text: `<from-neurath>\n${signLine('Neurath')} The backend restarted at ${when} UTC and cut ${cs.length === 1 ? 'one of your tasks' : `${cs.length} of your tasks`}: ${cs.map((c) => `${c.name ? `${c.name} ` : ''}${c.id.slice(0, 8)} ("${c.title}") ${DID[c.what]} ${c.state}`).join('; ')}. Check that each still has what it needs; send it a message if not.\n</from-neurath>`
  }))
}
