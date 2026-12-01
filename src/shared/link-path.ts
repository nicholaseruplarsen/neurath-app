export interface LinkPath {
  at: string
  path: 'direct' | 'relay' | null
  addr?: string | null
  relay?: string | null
  peerRelay?: string | null
  peer?: string
  ip?: string
  online?: boolean
  since?: string
  error?: string
  nudge?: { at: string; direct: boolean; said: string } | null
  stale?: boolean
}
