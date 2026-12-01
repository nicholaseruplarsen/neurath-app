import type { AgentStatus, QueuedMessage } from '../../../shared/agent'

export type Wait = { head: string; why: string | null; since: number | null; quiet?: boolean }

const QUEUE_ID_AT = /^0*(\d{13})-/

export function waitedSince(q: QueuedMessage, seen: number | undefined): number | null {
  const at = QUEUE_ID_AT.exec(q.id)?.[1]
  return at ? Number(at) : (seen ?? null)
}

export function waited(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}

const fromAgent = (text: string) => /^\s*</.test(text)

export function queuedWait(q: QueuedMessage, i: number, status: AgentStatus, who: string | null, host: string | null | undefined, since: number | null): Wait {
  const name = who?.replace(/\s*\([^)]*\)\s*$/, '').trim() || 'It'
  if (q.id.startsWith('sending-')) return { head: 'Sent', why: null, since: null }
  if (q.id.startsWith('held-')) return { head: 'Held', why: `${host ?? 'its machine'} isn’t answering; it goes once it does`, since }
  if (status.running) {
    const w = status.working
    return { head: 'Queued', why: !w ? `${name} is finishing a reply` : `goes in after ${name} finishes ${fromAgent(w.text) ? 'the agent’s message' : 'your message'}`, since }
  }
  if (status.busyIn) return { head: 'Queued', why: 'Claude Code is busy in another chat', since }
  if (i > 0) return { head: 'Queued', why: 'after the message above', since }
  return { head: 'Sent', why: null, since: null }
}

export function waitText(w: Wait, now: number): string {
  const long = w.since !== null && now - w.since >= 2000 ? ` ${waited(now - w.since)}` : ''
  if (!w.why || (w.quiet && !long)) return 'Sent'
  return `${w.head}${long} · ${w.why}`
}
