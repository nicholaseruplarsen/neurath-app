export interface DevFollow {
  state: string
  head: string
  at: string
  problem: string | null
  problemSince?: string | null
  pausedSince?: string | null
  fetchFailingSince?: string | null
  backend?: 'preview' | 'own'
  window?: { state: string; reason: string; since: string | null } | null
}

export const REASON_IN_TAG_MS = 5 * 60_000

export function pauseReason(problem: string): string {
  const why = problem.split('\n')[0].replace(/^Dev (paused: )?/, '').replace(/ \(saved as [^)]*\)$/, '')
  return why.length > 60 ? `${why.slice(0, 59)}…` : why
}

export function devTag(f: DevFollow | null, previewBranch: string | null, now = Date.now()): { label: string; title: string } | null {
  const release = f ? (f.backend ?? 'own') === 'own' : false
  const problem = f?.problem ?? (previewBranch === 'dev' && f && release ? 'The window runs the release’s backend, not dev’s: the dev preview’s backend didn’t build or the switch is under way (see the main process log)' : null)
  if (!problem) return null
  const since = f?.problemSince ? Date.parse(f.problemSince) : NaN
  const long = !release && now - since >= REASON_IN_TAG_MS
  return {
    label: release ? 'release backend' : long ? `dev paused: ${pauseReason(problem)}` : 'dev paused',
    title: `${problem}. New merges won’t show here until it’s fixed.${f?.head ? ` The window is on ${f.head}.` : ''}`
  }
}

export const STALE_MS = 3 * 60_000

export function followProblem(f: { state: string; at: string } | null, previewRunning: boolean, now = Date.now()): string | null {
  if (!previewRunning) return 'The dev preview isn’t running, so the window shows the release, not dev'
  if (!f) return null
  if (f.state.startsWith('paused') || f.state === 'not on dev') return `Dev ${f.state}`
  if (now - Date.parse(f.at) > STALE_MS) return `The dev preview last followed origin/dev ${Math.round((now - Date.parse(f.at)) / 60_000)} minutes ago`
  return null
}
