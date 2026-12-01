import { moduleCopy } from './module-copy'

const copy = moduleCopy('running-sha')
const running = copy.keep('running', () => ({ sha: '', want: '', oldSeen: 0 }))
const FF_RELOAD_SLACK_MS = 5000
const CONFIRM_MS = 3000

const holding = (): boolean => {
  const held = (window as unknown as { __neurathReload?: { pending: () => string | null; last?: () => number } }).__neurathReload
  if (!held?.pending()) return false
  return (held.last?.() ?? Infinity) >= (running.oldSeen ?? 0) - FF_RELOAD_SLACK_MS
}

export const runningSha = (): string => running.sha

export function noteCheckoutSha(sha: string, changed: () => void): void {
  if (sha === running.sha) {
    running.oldSeen = Date.now()
    return
  }
  if (holding()) return
  if (!running.sha) {
    running.sha = sha
    return
  }
  if (running.want === sha) return
  running.want = sha
  setTimeout(() => {
    if (running.want !== sha) return
    running.want = ''
    if (holding()) return
    running.sha = sha
    changed()
  }, CONFIRM_MS)
}
