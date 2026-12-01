import type { AgentView } from '../../../shared/agent'
import { journalPoll, journalTranscript } from './journal'

export const FIRST_ITEMS = 50

const asking = new Map<string, Promise<AgentView | null>>()

export function firstItems(chat: string, wanted: () => boolean, paint: (v: AgentView) => void): Promise<void> {
  let p = asking.get(chat)
  if (!p) {
    const started = performance.now()
    p = window.neurath
      .call<{ hash: string; bytes?: number; ms?: number; value?: AgentView }>('poll.ifChanged', 'agent.view', [FIRST_ITEMS, chat, true])
      .then(
        (r) => {
          const wall = performance.now() - started
          journalTranscript(chat, `agent.view:${FIRST_ITEMS}`, started, wall, r.bytes ?? 0)
          journalPoll(`agent.view:${FIRST_ITEMS}:${chat}`, wall, r.bytes ?? 0, typeof r.ms === 'number' ? ` be${r.ms}` : '')
          return r.value ?? null
        },
        () => null
      )
      .finally(() => asking.delete(chat))
    asking.set(chat, p)
  }
  return p.then((v) => {
    if (v && v.status.sessionId === chat && v.items.length && wanted()) paint({ ...v, partial: true })
  })
}
