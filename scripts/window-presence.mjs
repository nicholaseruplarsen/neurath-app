import { execFileSync } from 'node:child_process'
import { readBridge } from './bridge-proxy.mjs'
import { parseIdleMs, parseLocked } from './deliver-guard.mjs'

const REFRESH_MS = 5_000
let seen = { screen: null, notesFloat: null, screenAt: 0, error: null }
let asking = null
let askedAt = 0

function askScreen() {
  if (asking) return asking
  if (Date.now() - askedAt < REFRESH_MS) return Promise.resolve()
  const b = readBridge()
  if (!b) return void (seen = { ...seen, error: 'no backend bridge' }), Promise.resolve()
  askedAt = Date.now()
  const origin = `http://127.0.0.1:${b.port}`
  asking = fetch(`${origin}/__bridge/call`, {
    method: 'POST',
    headers: { authorization: `Bearer ${b.token}`, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'ui.run', args: ['ui.state', []] }),
    signal: AbortSignal.timeout(5_000)
  })
    .then((r) => r.json())
    .then((o) => {
      if (!o?.ok || typeof o.value?.screen !== 'string') return void (seen = { ...seen, error: String(o?.error ?? 'no screen in ui.state') })
      seen = { screen: o.value.screen, notesFloat: typeof o.value.notesFloat === 'boolean' ? o.value.notesFloat : null, screenAt: Date.now(), error: null }
    })
    .catch((e) => void (seen = { ...seen, error: e.message }))
    .finally(() => (asking = null))
  return asking
}

const ioreg = (args) => {
  try {
    return execFileSync('ioreg', args, { encoding: 'utf8', timeout: 3_000, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return ''
  }
}

export const guardHere = () => process.env.HARNESS_DELIVER_GUARD === '1' || (process.env.HARNESS_DELIVER_GUARD !== '0' && process.platform === 'darwin')

export function presence() {
  askScreen()
  return {
    ...seen,
    idleMs: parseIdleMs(ioreg(['-c', 'IOHIDSystem', '-d', '4'])),
    locked: parseLocked(ioreg(['-n', 'Root', '-d1', '-a']))
  }
}

export async function freshPresence(maxAgeMs = REFRESH_MS) {
  if (Date.now() - seen.screenAt > maxAgeMs) {
    askedAt = 0
    await askScreen()
  }
  return presence()
}
