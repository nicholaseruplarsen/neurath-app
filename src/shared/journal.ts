export interface JournalStat {
  key: string
  n: number
  p50: number | null
  p95: number | null
  waited?: string
}

export interface JournalLine {
  t: number
  k: string
  a?: string
  s?: string
  d?: number
  [key: string]: unknown
}

export interface JournalSummary {
  day: string
  inputs: number
  actions: JournalStat[]
  screens: JournalStat[]
  slowest: JournalLine[]
  bySha: Record<string, Record<string, number>>
  jank: {
    minutes: number
    longFrames: number
    blockedMs: number
    worstGap: number
    heapMb: number | null
    dom: number | null
    calls: Record<string, number>
    restartsPerHour?: { last: number; peak: number } | null
  }
}

export interface JournalView {
  today: JournalSummary | null
  yesterday: JournalSummary | null
  bytes: number
  dir: string
}
