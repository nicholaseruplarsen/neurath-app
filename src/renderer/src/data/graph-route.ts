import { sessionHash } from './sessions'
import type { GraphRef } from './graph'

export function agentHash(ref: GraphRef): string {
  if (ref.kind === 'session') return sessionHash(ref)
  return `#/session/${ref.provider}/${encodeURIComponent(ref.sessionId)}/agent/${encodeURIComponent(ref.agentId)}`
}
