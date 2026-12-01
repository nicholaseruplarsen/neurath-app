export interface ProcGroup {
  name: string
  count: number
  cpu: number
  mb: number
}

export interface SessionLoad {
  id: string
  cwd: string | null
  cpu: number
  mb: number
  procs: number
  top: ProcGroup[]
  heaviest: string | null
}

export interface ResourcesView {
  at: string
  cores: number
  load: number
  sessions: SessionLoad[]
  others: ProcGroup[]
  error: string | null
}
