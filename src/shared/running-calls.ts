export interface RunningCall {
  id: string
  name: string
  description: string | null
  command: string | null
  background: boolean
  startedAt: string | null
  output: { lines: string[]; more: boolean; bytes: number; updatedAt: string } | null
  outputSeen: 'file' | 'none' | 'unavailable' | 'not-shell'
}
