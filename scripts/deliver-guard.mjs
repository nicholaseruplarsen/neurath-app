export const QUIET_MS = 30_000
export const FOLLOW_POLL_MS = 60_000
export const SCREEN_STALE_MS = 90_000
export const HANDOFF_MS = 15 * 60_000

export function parseHandoff(text, now) {
  let o
  try {
    o = JSON.parse(String(text ?? ''))
  } catch {
    return null
  }
  if (!o || o.force !== true || typeof o.sha !== 'string' || !/^[0-9a-f]{7,40}$/.test(o.sha)) return null
  const at = Date.parse(o.at)
  if (!Number.isFinite(at) || now - at > HANDOFF_MS || at - now > 60_000) return null
  return { sha: o.sha, pr: o.pr ?? null, at, why: String(o.why ?? 'Iterate ship') }
}
export const handoffText = (sha, pr, why, now = Date.now()) => JSON.stringify({ force: true, sha, pr, why, at: new Date(now).toISOString() })

export const touchesWindow = (rel) => /^src\/(renderer|shared|preload)\//.test(String(rel).split('\\').join('/')) || rel === 'package-lock.json'

const secs = (ms) => `${Math.round(ms / 1000)} s`

export function deliverNow(p, now, { quietMs = QUIET_MS } = {}) {
  if (p?.locked === true) return { ok: true, kind: 'locked', why: 'the Mac’s screen is locked' }
  const idle = typeof p?.idleMs === 'number' && Number.isFinite(p.idleMs) ? p.idleMs : null
  if (idle === null) return { ok: true, kind: 'screen', why: 'input idle time unknown' }
  if (idle >= quietMs) return { ok: true, kind: 'quiet', why: `no input for ${secs(idle)}` }
  return { ok: false, kind: 'active', why: `last input ${secs(idle)} ago: a task's save waits for ${secs(quietMs)} without input so a half-typed draft isn't reloaded away` }
}

export function parseIdleMs(text) {
  const m = String(text ?? '').match(/"HIDIdleTime"\s*=\s*(\d+)/)
  return m ? Math.floor(Number(m[1]) / 1e6) : null
}

export function parseLocked(text) {
  const t = String(text ?? '')
  if (!t.includes('IOConsoleUsers')) return null
  const m = t.match(/<key>CGSSessionScreenIsLocked<\/key>\s*<(true|false)\s*\/>/)
  return m ? m[1] === 'true' : false
}
