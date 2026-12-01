import type { AgentStatus, AgentView, FailedMessage } from '../../../shared/agent'

const attr = (head: string, name: string): string | null => new RegExp(`\\b${name}="([^"]*)"`).exec(head)?.[1] ?? null

export function failedPreview(text: string): { from: string; title: string | null; body: string } {
  const head = /^\s*<([a-z-]+)([^>]*)>/.exec(text)
  let from = 'You'
  let title: string | null = null
  if (head) {
    const [, tag, attrs] = head
    if (tag === 'task-update') {
      from = attr(attrs, 'agent') ?? 'A task'
      title = attr(attrs, 'title')
    } else if (tag === 'agent-message') from = attr(attrs, 'from') ?? 'An agent'
    else if (tag.startsWith('from-')) from = attr(attrs, 'name') ?? tag.slice(5).replace(/^./, (c) => c.toUpperCase())
    else from = attr(attrs, 'name') ?? attr(attrs, 'agent') ?? attr(attrs, 'chat') ?? attr(attrs, 'from') ?? tag
  }
  const body = text
    .replace(/<\/?[a-z][a-z-]*(?:\s[^>]*)?>/g, ' ')
    .split('\n')
    .filter((l) => !/^\s*From .{1,120}not from Owner\.\s*$/.test(l))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  return { from, title, body }
}

export function shortReason(error: string): string {
  return error
    .replace(/^Claude Code:\s*/, '')
    .replace(/^You(?:'|’)?ve (?:hit|reached) your /i, '')
    .trim()
}

export function sharedReason(failed: FailedMessage[]): string {
  const reasons = [...new Set(failed.map((f) => shortReason(f.error)))]
  return reasons.length === 1 ? reasons[0] : `${reasons.length} different reasons`
}

export async function retryAll(ids: string[]): Promise<AgentStatus | null> {
  let last: AgentStatus | null = null
  for (const id of ids) last = await window.neurath.agent.retry(id)
  return last
}

export async function discardAll(ids: string[]): Promise<{ status: AgentStatus | null; refused: string[]; error: Error | null }> {
  const out = await Promise.allSettled(ids.map((id) => window.neurath.agent.discard(id)))
  const ok = out.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
  const refused = ids.filter((_, i) => out[i].status === 'rejected')
  const bad = out.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined
  return { status: ok.at(-1) ?? null, refused, error: bad ? (bad.reason as Error) : null }
}

export async function failedIn(chat: string): Promise<FailedMessage[]> {
  const v = await window.neurath.call<AgentView>('agent.view', 1, chat, true)
  return v.status.failed
}
