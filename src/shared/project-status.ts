export type Field<T> = { value: T; source: string } | { value: null; empty: string; source?: string }

export interface ProjectDecision {
  id: string
  chat: string
  name: string
  text: string
  at: string
  kind: 'question' | 'failed' | 'message' | 'forward' | 'needs_you'
  reserved?: string
}

export interface ProjectSpend {
  tenants: string[]
  daySpent: number
  dayCap: number
  monthSpent: number
  monthCap: number
}

export interface ProjectStatus {
  id: string
  name: string
  parent: string | null
  chat: string | null
  lead: string | null
  working: boolean
  goal: Field<string>
  status: Field<string>
  result: Field<{ text: string; at: string | null; url: string | null }>
  milestone: Field<{ text: string; date: string | null }>
  spend: Field<ProjectSpend>
  decisions: ProjectDecision[]
  open: number
  running: number
  isGroup?: true
}

export interface ProjectsStatusView {
  at: string
  projects: ProjectStatus[]
  problems: string[]
}

export interface ProjectSettings {
  goal?: string | null
  milestone?: string | null
  milestoneDate?: string | null
}
