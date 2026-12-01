import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { logEvent } from './events'
import { describeTrip, type LoopTrip } from '../shared/loop-guard'
import { RECOVER_ACTIONS, type HealthFile, type RecoverAction, type RecoverRequest } from '../shared/window-health'

const dir = () => join(homedir(), '.neurath')
export const recoverFile = () => join(dir(), 'recover-now.json')
export const healthFile = () => join(dir(), 'window-health.json')
export const tripsFile = () => join(dir(), 'window-trips.jsonl')

function request(r: RecoverRequest): void {
  mkdirSync(dir(), { recursive: true })
  writeFileSync(recoverFile(), JSON.stringify(r) + '\n')
}

export function windowTrip(t: LoopTrip): { ok: true; dialog: boolean } {
  const line = { ...t, stack: String(t.stack ?? '').slice(0, 4000) }
  logEvent('window.loop', { kind: t.kind, key: t.key, rate: t.rate, region: t.region, window: t.window, url: t.url })
  mkdirSync(dir(), { recursive: true })
  appendFileSync(tripsFile(), JSON.stringify(line) + '\n')
  const dialog = t.window !== 'browser'
  if (dialog) request({ action: 'dialog', at: Date.now(), reason: `The loop guard stopped a loop: ${describeTrip(t)}.`, by: 'guard' })
  return { ok: true, dialog }
}

export function windowRecover(action: unknown, reason?: unknown): { ok: true; note: string } {
  const a = (action ?? 'dialog') as RecoverAction
  if (!RECOVER_ACTIONS.includes(a)) throw new Error(`action is one of ${RECOVER_ACTIONS.join(', ')}`)
  request({ action: a, at: Date.now(), reason: typeof reason === 'string' ? reason.slice(0, 500) : '', by: 'call' })
  const what = a === 'dialog' ? 'the recovery dialog opens' : a === 'reload' ? 'the window reloads' : a === 'safe' ? 'the window reloads in safe mode' : a === 'rollback' ? 'the window rolls back to the last good build' : 'the window goes back to dev'
  return { ok: true, note: `${what} within a second, if the app runs a build with the recovery watcher (window.health shows its state)` }
}

export function windowHealth(): (HealthFile & { recentTrips: unknown[] }) | { lastGood: null; running: null; trips: []; updated: 0; recentTrips: unknown[]; note: string } {
  let recentTrips: unknown[] = []
  try {
    recentTrips = readFileSync(tripsFile(), 'utf8').trim().split('\n').slice(-10).flatMap((l) => {
      try {
        return [JSON.parse(l)]
      } catch {
        return []
      }
    })
  } catch {}
  try {
    return { ...(JSON.parse(readFileSync(healthFile(), 'utf8')) as HealthFile), recentTrips }
  } catch {
    return { lastGood: null, running: null, trips: [], updated: 0, recentTrips, note: 'The app has not written window-health.json yet: it runs a build without the window watchdog, or has not run 60 s.' }
  }
}
