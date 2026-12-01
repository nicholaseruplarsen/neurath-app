import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deliverNow, parseIdleMs, parseLocked, touchesWindow } from './deliver-guard.mjs'

const now = 1_000_000_000
const s = 1000
const at = (screen, idleS, extra = {}) => ({ screen, notesFloat: false, screenAt: now - 2 * s, idleMs: idleS === null ? null : idleS * s, locked: false, ...extra })

test('any screen, Learn included: a save goes once input has been quiet for 30 s, waits while he types', () => {
  assert.equal(deliverNow(at('learn', 10), now).kind, 'active')
  assert.equal(deliverNow(at('harness', 10), now).ok, false)
  assert.equal(deliverNow(at('learn', 31), now).ok, true)
  assert.equal(deliverNow(at(null, 31), now).ok, true)
})

test('idle time unknown or screen locked: goes', () => {
  assert.equal(deliverNow(at('learn', null), now).ok, true)
  assert.equal(deliverNow(at('learn', 1, { locked: true }), now).ok, true)
})

test('which files reach the window', () => {
  assert.ok(touchesWindow('src/renderer/src/recover.ts'))
  assert.ok(touchesWindow('src/shared/control.ts'))
  assert.ok(touchesWindow('package-lock.json'))
  assert.ok(!touchesWindow('src/backend/index.ts'))
  assert.ok(!touchesWindow('scripts/live.mjs'))
  assert.ok(!touchesWindow('docs/feature-map.md'))
})

test('parses ioreg idle time and lock state', () => {
  assert.equal(parseIdleMs('    | |   "HIDIdleTime" = 125000000000\n'), 125_000)
  assert.equal(parseIdleMs('nothing'), null)
  const users = (locked) => `<key>IOConsoleUsers</key><array><dict>${locked === undefined ? '' : `<key>CGSSessionScreenIsLocked</key>\n<${locked}/>`}<key>kCGSSessionOnConsoleKey</key><true/></dict></array>`
  assert.equal(parseLocked(users('true')), true)
  assert.equal(parseLocked(users('false')), false)
  assert.equal(parseLocked(users()), false)
  assert.equal(parseLocked(''), null)
})
