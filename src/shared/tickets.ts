import type { BoardHolder, BoardLease } from './board'

export type TicketColumn = 'todo' | 'doing' | 'needs_you' | 'done'

export const TICKET_COLUMNS: TicketColumn[] = ['todo', 'doing', 'needs_you', 'done']

export const COLUMN_LABEL: Record<TicketColumn, string> = {
  todo: 'To do',
  doing: 'In progress',
  needs_you: 'Needs you',
  done: 'Done'
}

export const AGENTLESS_TODO_ONLY = 'A ticket with no chat stays in To do: In progress, Needs you and Done each need a chat Owner can open. Start a task on it (start_task with ticket) and it moves itself, or remove it once it isn’t needed.'

export const AGENTLESS_HINT = 'No chat on it yet, so it stays in To do'

export interface Ticket {
  id: string
  coordinator: string
  title: string
  note: string | null
  column: TicketColumn
  chat: string | null
  pr: { number: number; url: string | null } | null
  by: 'you' | 'coordinator' | 'agent'
  createdAt: string
  updatedAt: string
  synced?: string
  hidden?: boolean
  labels?: string[]
  blockedBy?: string[]
  lease?: BoardLease | null
  assignee?: BoardHolder | null
  watchers?: string[]
  creator?: string
}

export interface TicketView extends Ticket {
  chatTitle: string | null
  cwd: string | null
  state: string | null
}
