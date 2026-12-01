import { useAgentNotes } from './agent-notes'
import { useInbox } from './inbox'

export const subtitleOf = (purpose: string | null | undefined, doing: string | null | undefined): string | null =>
  purpose?.replace(/\s+/g, ' ').trim() || doing || null

export function useChatSubtitle(id: string | null | undefined): string | null {
  const { value: notes } = useAgentNotes(id ?? '', false)
  const doing = useInbox()?.rows.find((r) => r.id === id)?.doing ?? null
  return id ? subtitleOf(notes?.sections.purpose?.text, doing) : null
}
