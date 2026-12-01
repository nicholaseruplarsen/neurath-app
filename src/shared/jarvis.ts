import type { TaskState } from './coordinator'
import type { TicketColumn } from './tickets'

export interface JarvisNote {
  id: string
  kind: 'preference' | 'decision' | 'approved' | 'rejected' | 'phrasing'
  text: string
  at: string
}

export interface JarvisTarget {
  id: string
  name: string
  kind: 'harness' | 'venture' | 'research' | 'compute' | 'project'
  role: string
  cwd: string | null
  working: boolean
  tasks: { id: string; title: string; state: TaskState }[]
  tickets: { id: string; title: string; column: TicketColumn }[]
  needsYou: number
}

export interface JarvisView {
  id: string
  targets: JarvisTarget[]
  memory: JarvisNote[]
}
