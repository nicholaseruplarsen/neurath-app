export type HistoryWho = 'user' | 'agent'
export type HistoryVia = 'window' | 'phone' | 'browser' | 'app_call' | 'mcp'
export type HistoryFilter = 'user' | 'agent' | 'both'

export type HistoryKind = 'send' | 'model' | 'chat' | 'ticket' | 'setting' | 'note' | 'task' | 'approval' | 'window' | 'other'

export const HISTORY_KINDS: { kind: HistoryKind; label: string }[] = [
  { kind: 'send', label: 'Messages' },
  { kind: 'model', label: 'Models' },
  { kind: 'chat', label: 'Chats' },
  { kind: 'task', label: 'Tasks' },
  { kind: 'ticket', label: 'Tickets' },
  { kind: 'setting', label: 'Settings' },
  { kind: 'note', label: 'Notes and profiles' },
  { kind: 'approval', label: 'Approvals' },
  { kind: 'window', label: 'Window' },
  { kind: 'other', label: 'Other' }
]

export interface HistoryUndo {
  method: string
  args: unknown[]
  label: string
}

export interface HistoryEntry {
  id: string
  at: string
  who: HistoryWho
  agent?: string
  chat?: string
  via: HistoryVia
  host: string
  method: string
  kind: HistoryKind
  what: string
  where?: string
  whereChat?: string
  preview?: string
  undo?: HistoryUndo
  undone?: string
  undoOf?: string
  ok: boolean
  error?: string
  durationMs?: number
}

export interface HistoryQuery {
  who?: HistoryFilter
  kind?: HistoryKind | null
  q?: string
  before?: string
  limit?: number
}

export interface HistoryPage {
  entries: HistoryEntry[]
  more: boolean
  hosts: string[]
}

export interface HistoryCaller {
  client?: 'window' | 'phone' | 'browser' | 'headless' | 'relay'
  agent?: string
  window?: 'main' | 'float'
}

export const PREVIEW_CHARS = 120
