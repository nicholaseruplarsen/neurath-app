export const HEALTHY_FOR_MS = 10 * 60_000
export const MEMORY_LIMIT_MB = 3072
export const CPU_LIMIT_PERCENT = 90
export const CPU_SAMPLES = 4
export const UNRESPONSIVE_GRACE_MS = 8_000
export const AUTO_DIALOG_GAP_MS = 2 * 60_000
export const REQUEST_FRESH_MS = 60_000
export const ROLLBACK_BRANCH = 'last-good'

export interface Health {
  commit: string | null
  since: number
}

export interface LastGood {
  commit: string
  subject: string
  at: number
  root: string
}

export interface TripNote {
  at: number
  reason: string
  detail: string
}

export interface HealthFile {
  lastGood: LastGood | null
  running: { commit: string | null; since: number; branch: string | null; root: string | null }
  trips: TripNote[]
  updated: number
}

export type RecoverAction = 'dialog' | 'reload' | 'safe' | 'rollback' | 'dev'
export const RECOVER_ACTIONS: RecoverAction[] = ['dialog', 'reload', 'safe', 'rollback', 'dev']

export interface RecoverRequest {
  action: RecoverAction
  at: number
  reason: string
  by: string
}

export function advanced(h: Health, e: { now: number; commit: string | null; healthy: boolean }): { health: Health; good: string | null } {
  if (!e.healthy || !e.commit) return { health: { commit: e.commit, since: e.now }, good: null }
  const health = h.commit === e.commit ? h : { commit: e.commit, since: e.now }
  return { health, good: e.now - health.since >= HEALTHY_FOR_MS ? e.commit : null }
}

export const reset = (h: Health, now: number): Health => ({ commit: h.commit, since: now })

export function parsedRequest(text: string, after: number, now: number): RecoverRequest | null {
  let r: Partial<RecoverRequest> | null = null
  try {
    r = JSON.parse(text) as Partial<RecoverRequest>
  } catch {
    return null
  }
  if (!r || !RECOVER_ACTIONS.includes(r.action as RecoverAction) || typeof r.at !== 'number') return null
  if (r.at <= after || now - r.at > REQUEST_FRESH_MS) return null
  return { action: r.action as RecoverAction, at: r.at, reason: typeof r.reason === 'string' ? r.reason : '', by: typeof r.by === 'string' ? r.by : 'unknown' }
}

export interface DialogChoice {
  action: Exclude<RecoverAction, 'dialog'> | 'cancel'
  label: string
}

export function ago(ms: number): string {
  const m = Math.round(ms / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`
}

export function dialogChoices(o: { lastGood: LastGood | null; running: string | null; onRollback: boolean; canRollback: boolean; now: number }): DialogChoice[] {
  const out: DialogChoice[] = [
    { action: 'reload', label: 'Reload window' },
    { action: 'safe', label: 'Reload in safe mode' }
  ]
  if (o.onRollback) out.push({ action: 'dev', label: 'Back to dev' })
  else if (o.canRollback && o.lastGood && o.lastGood.commit !== o.running) out.push({ action: 'rollback', label: `Roll back to ${o.lastGood.commit.slice(0, 7)} (${ago(o.now - o.lastGood.at)})` })
  out.push({ action: 'cancel', label: 'Cancel' })
  return out
}

export function dialogDetail(o: { reason: string; lastGood: LastGood | null; running: string | null; onRollback: boolean; canRollback: boolean; now: number }): string {
  const lines = [o.reason || 'Choose how to bring the window back.']
  lines.push('', 'Safe mode opens the default layout: no pop-outs or chat tabs restored (they are kept: Restore layout on the safe-mode banner brings them back).')
  if (o.onRollback) lines.push('', 'The window runs the last good build now. Back to dev returns it to dev and its live changes.')
  else if (!o.canRollback) lines.push('', 'Roll back needs the window to run from the dev preview.')
  else if (!o.lastGood) lines.push('', 'No last good build yet: one is recorded once the window has run a dev commit for 10 minutes without a freeze.')
  else if (o.lastGood.commit === o.running) lines.push('', `The window already runs the last good build (${o.lastGood.commit.slice(0, 7)}).`)
  else lines.push('', `Roll back serves the renderer from ${o.lastGood.commit.slice(0, 7)} "${o.lastGood.subject}", which ran healthy for 10 minutes ${ago(o.now - o.lastGood.at)}. Your data, chats and dev are untouched.`)
  return lines.join('\n')
}

export function overMemory(mb: number): boolean {
  return mb > MEMORY_LIMIT_MB
}

export function cpuStreak(prev: number, percent: number): number {
  return percent >= CPU_LIMIT_PERCENT ? prev + 1 : 0
}

export const tripsKept = (trips: TripNote[], t: TripNote): TripNote[] => [...trips, t].slice(-20)

export const SAFE_MODE_BACKUP = 'safeMode.backup'
const SAFE_MODE_PATTERNS = [/^floatingChat$/, /^floatingChat\.pin:/, /^chatTabs\./, /^chatGroups\./, /^harness\.grid\.selected$/, /^learn\.grid\.(selected|task|below)$/, /^[a-z]+\.orch\.below$/, /^learn\.notes\.float$/]

export const safeModeKeys = (keys: string[]): string[] => keys.filter((k) => SAFE_MODE_PATTERNS.some((p) => p.test(k)))
