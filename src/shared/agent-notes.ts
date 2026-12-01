export const NOTE_SECTIONS = ['purpose', 'scope', 'goal', 'rules', 'progress', 'waiting', 'memory', 'meta'] as const
export type NoteSection = (typeof NOTE_SECTIONS)[number]

export const SECTION_LABEL: Record<NoteSection, string> = { purpose: 'Purpose', scope: 'Scope', goal: 'Goal', rules: 'Rules', progress: 'Progress', waiting: 'Waiting on you', memory: 'Memory', meta: 'Meta commentary' }
export const SECTION_ABOUT: Record<NoteSection, string> = {
  purpose: 'One line, at most about 6 words, shown beside its name in the chat header (double-click it there to edit): what this chat is for (e.g. “Coordinates work on Neurath”). Put at the start of every message it gets.',
  scope: 'What is and isn’t this agent’s to do: its areas, repos, limits. Put at the start of every message it gets.',
  goal: 'What this agent works toward. Put at the start of every message it gets.',
  rules: 'How it should work: standing instructions for this agent.',
  progress: 'Where the work stands: done, open, next.',
  waiting: 'What waits on Owner right now: one markdown bullet per item, "**Short title:** one line on what he must decide or do", with its PR, KB post or link where there is one. Shown in the Status card of your chat header, where he can tick an item off. Replace it whenever the list changes, and write it empty when nothing waits on him. Use it instead of burying a "Waiting on you" list in a message. Neurath also adds a turn’s ending question to Owner here by itself ("**Asked:** … _(asked <time>)_"), and drops it when he types in your chat; rewrite or drop those lines like your own when the question is settled.',
  memory: 'What it should keep knowing across turns and compactions.',
  meta: 'Commentary on the agent itself: how it is doing, what to change.'
}

export interface NoteText {
  text: string
  by: string
  at: string
}

export interface NoteEdit extends NoteText {
  section: NoteSection
  restored?: string
}

export interface AgentNotes {
  chat: string
  sections: Partial<Record<NoteSection, NoteText>>
  history: NoteEdit[]
}

export const isSection = (s: unknown): s is NoteSection => typeof s === 'string' && (NOTE_SECTIONS as readonly string[]).includes(s)
