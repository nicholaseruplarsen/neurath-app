import type { InboxRow } from '../../../shared/inbox'

export interface ComputeAsk {
  id: string
  name: string
  question: string
  waits: string | null
  at: string
}

const WAITS = /\bWaits:\s*([a-z-]+)/i

function questionOf(text: string): string {
  const before = text.split(WAITS)[0].trim()
  const asks = before.match(/[^.?!]*\?/g)
  const q = asks?.[asks.length - 1]?.trim()
  return q || before || text.trim()
}

export function computeAsks(rows: InboxRow[] | null | undefined, group = 'Compute'): ComputeAsk[] {
  const out: ComputeAsk[] = []
  for (const r of rows ?? []) {
    if (r.archived || r.state === 'done' || r.kind === 'jarvis' || r.kind === 'orchestrator' || r.group !== group) continue
    const text = r.latest?.mine ? r.latest.text : ''
    const tagged = WAITS.test(text)
    if (r.state !== 'needs_you' && !tagged) continue
    out.push({
      id: r.id,
      name: r.name,
      question: text ? questionOf(text) : (r.doing ?? 'Waiting on you'),
      waits: text.match(WAITS)?.[1]?.toLowerCase() ?? null,
      at: r.latest?.at ?? r.at,
    })
  }
  return out.sort((a, b) => b.at.localeCompare(a.at))
}
