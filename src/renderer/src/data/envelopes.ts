import { useInbox } from './inbox'
import { envelopeSender, type Envelope } from '../../../shared/envelope'
import type { AgentName } from '../../../shared/inbox'

export { envelope, envelopeVerb, withoutInjected, type Envelope } from '../../../shared/envelope'

export function useEnvelopeSender(e: Envelope | null): { id: string | null; agent: AgentName } | null {
  const inbox = useInbox()
  return e ? envelopeSender(e, inbox?.names ?? {}) : null
}
