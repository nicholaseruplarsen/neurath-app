import { requestOpenChat } from './requests'
import type { SessionSummary } from '../../../shared/sessions'

const continueLive = (session: SessionSummary) => Date.now() - Date.parse(session.updatedAt) < 3 * 60_000

export const continueForks = (session: SessionSummary) => session.provider !== 'claude-code' && continueLive(session)

export const continueTakesOver = (session: SessionSummary) => session.provider === 'claude-code' && continueLive(session)

export async function continueChat(session: SessionSummary, text: string): Promise<void> {
  if (continueTakesOver(session)) {
    const { chat } = await window.neurath.call<{ chat: string }>('agent.takeOver', session.id, session.cwd ?? '', text, crypto.randomUUID(), true)
    requestOpenChat(chat)
    window.location.hash = '/harness'
    return
  }
  const status = await window.neurath.call<{ sessionId: string }>('agent.adopt', session.id, session.cwd ?? '', continueForks(session), session.provider)
  await window.neurath.call('agent.send', text, [], crypto.randomUUID(), status.sessionId)
  requestOpenChat(status.sessionId)
  window.location.hash = '/harness'
}
