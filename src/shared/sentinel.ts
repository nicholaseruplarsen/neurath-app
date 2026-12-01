export const SENTINEL = {
  name: 'Sentinel',
  role: 'SRE',
  about: 'Watches the window and the Mac↔devbox link with minute probes that cost no tokens, wakes only when one fails, then fixes it within its limits or starts a task, and reports to Harness'
}

export interface SentinelIncident {
  id: string
  key: string
  cls: 'window' | 'link'
  what: string
  since: string
  openedAt: string
  lastSeen: string
  checks: number
  evidence: string[]
  latest: string[]
  resolvedAt: string | null
  synthetic: boolean
}

export interface SentinelProbe {
  key: string
  cls: 'window' | 'link'
  ok: boolean
  what: string
  failingSince: string | null
}

export interface SentinelView {
  lastTickAt: string | null
  probes: SentinelProbe[]
  open: SentinelIncident[]
  history: SentinelIncident[]
  chat: string | null
}
