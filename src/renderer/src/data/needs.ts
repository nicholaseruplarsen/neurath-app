import type { ProjectDecision } from '../../../shared/project-status'
import type { Task } from '../../../shared/coordinator'
import { clean } from './clean-line'

export type Tone = 'red' | 'amber' | 'blue'
export type NeedItem = { id: string; chat: string; text: string; tone: Tone; key: string }
export type OffTrack = { id: string; chat: string; text: string }


export function plainLine(s: string, max = 70): string {
  const t = clean(s, 400)
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\(?\b(?:PR|pull)\s*#?\d+\)?|\(#\d+\)|#\d{2,6}\b/gi, '')
    .replace(/\b[0-9a-f]{8}\b/g, '')
    .replace(/^(?:from \w+[^:]*:|\w+ here[:,])\s*/i, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([,.;:?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim()
  const first = /^(.+?[.?!])(\s|$)/.exec(t)?.[1] ?? t
  return first.length > max ? `${first.slice(0, max - 1).trimEnd()}…` : first
}

const TONE_OF_KIND: Record<ProjectDecision['kind'], Tone> = {
  question: 'amber',
  needs_you: 'amber',
  failed: 'amber',
  message: 'blue',
  forward: 'blue'
}

const toneOf = (d: Pick<ProjectDecision, 'kind' | 'reserved'>): Tone => (d.reserved ? 'red' : TONE_OF_KIND[d.kind])

export function needItems(decisions: ProjectDecision[]): NeedItem[] {
  const seen = new Set<string>()
  const out: NeedItem[] = []
  for (const d of decisions) {
    const id = d.id.startsWith('task:') ? d.id.split(':').slice(0, 2).join(':') : d.chat
    if (seen.has(id)) continue
    seen.add(id)
    const line = plainLine(d.text)
    const tone = toneOf(d)
    const text = tone === 'amber' && d.kind !== 'failed' && !line.endsWith('?') ? `Decide: ${line}` : line
    out.push({ id, chat: d.chat, text, tone, key: `${tone}|${text}` })
  }
  return out
}

export function offTrackOf(tasks: Task[]): OffTrack[] {
  return tasks
    .filter((t) => t.state === 'failed')
    .map((t) => ({ id: t.id, chat: t.id, text: `${plainLine(t.title, 60)}: failed` }))
}
