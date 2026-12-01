import { useRef, type KeyboardEvent, type MouseEvent } from 'react'
import type { AgentProfile } from '../../../shared/agent-profile'
import { profileHash } from '../../../shared/agent-profile'
import type { InboxView } from '../../../shared/inbox'
import { usePolled } from './polled'

export const profileLoad = (id: string, limit: number) => () => window.neurath.call<AgentProfile | null>('agents.profile', id, limit)
import { openAgent } from './home'
import { openingChat, openSession } from './chat-open'
import { paneOf, showInPane } from './pane-profile'

export function openProfile(id: string, from?: Element | null): void {
  const pane = paneOf(from)
  if (pane) showInPane(pane, id)
  else window.location.hash = profileHash(id)
}

export const profileClick = (id: string | null | undefined) => (e: MouseEvent | KeyboardEvent) => {
  if (!id) return
  e.preventDefault()
  e.stopPropagation()
  openProfile(id, e.currentTarget as Element)
}

export function useAgentProfile(id: string, limit = 3, contentWaitsForIt = true): { value: AgentProfile | null; error: string | null; reload: () => void } {
  const { value, error, reload } = usePolled(`agents.profile:${id}:${limit}`, profileLoad(id, limit), 5000, contentWaitsForIt)
  const last = useRef<AgentProfile | null>(null)
  if (value) last.current = value
  return { value: value ?? last.current, error, reload }
}

export async function openAgentChat(id: string): Promise<void> {
  openingChat(id)
  const view = await window.neurath.call<InboxView | null>('inbox.view')
  const row = view?.rows.find((r) => r.id === id)
  if (row) return openAgent(row.id)
  openSession({ provider: 'claude-code', id })
}
