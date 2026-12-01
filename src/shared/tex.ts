export interface TexProblem {
  severity: 'error' | 'warning'
  file: string
  line: number
  message: string
}

export interface TexBuild {
  ok: boolean
  ms: number
  pdf: string | null
  fresh?: boolean
  root?: string
  problems: TexProblem[]
  error?: string
  logTail?: string
}

export interface TexExport {
  path: string
  size: number
}

export interface SyncSpot {
  page: number
  x: number
  y: number
  w: number
  h: number
  line: number
}

export interface SyncSource {
  file: string
  line: number
}
