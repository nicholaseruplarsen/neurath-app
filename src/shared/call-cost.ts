export interface CallCost {
  calls: number
  results: number | null
  turns?: number
  output?: number
  input?: number
  cacheRead?: number
  cacheWrite?: number
  shared?: boolean
}
