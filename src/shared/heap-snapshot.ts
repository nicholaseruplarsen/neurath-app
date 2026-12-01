export const HEAP_DIR = '.neurath/journal/heap'
export const HEAP_REQUEST = 'want-heap-snapshot'
export const HEAP_LAST = 'last.json'

export interface HeapSnapshotTaken {
  ok: boolean
  path?: string
  at: string
  ms?: number
  bytes?: number
  error?: string
}

export interface HeapGroup {
  name: string
  count: number
  kb: number
}

export interface HeapSummary {
  path: string
  totalMb: number
  nodes: number
  scripts: number
  groups: HeapGroup[]
}

export interface HeapDiff {
  before: Omit<HeapSummary, 'groups'>
  after: Omit<HeapSummary, 'groups'>
  minutes: number
  grew: { name: string; count: number; kb: number }[]
}
