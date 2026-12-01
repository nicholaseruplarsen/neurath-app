import type { AgentNotes, NoteSection } from '../../../shared/agent-notes'
import { backendPoll, usePolled } from './polled'

export const notesKey = (id: string) => `agents.notes:${id}`
export const loadNotes = (id: string) => backendPoll<AgentNotes | null>('agents.notes', id)

export function useAgentNotes(id: string, contentWaitsForIt = true) {
  return usePolled(notesKey(id), loadNotes(id), 5000, contentWaitsForIt)
}

export const setNotes = (id: string, section: NoteSection, text: string) => window.neurath.call<AgentNotes>('agents.setNotes', id, section, text)
export const restoreNotes = (id: string, section: NoteSection, at: string) => window.neurath.call<AgentNotes>('agents.restoreNotes', id, section, at)
