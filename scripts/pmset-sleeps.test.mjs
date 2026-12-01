import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSleeps, sleptWithin } from '../src/backend/pmset-sleeps.ts'

const LOG = [
  "2026-11-25 20:59:18 +0800 Wake                \tWake from Normal Sleep [CDNVA] : due to UserActivity",
  "2026-11-25 21:23:18 +0800 Sleep               \tEntering Sleep state due to 'Idle Sleep':TCPKeepAlive=active Using AC (Charge:100%) 1 secs",
  "2026-11-25 21:38:47 +0800 DarkWake            \tDarkWake from Deep Idle [CDNP] : due to RTC/Maintenance Using AC (Charge:100%) 2 secs",
  "2026-11-25 21:38:49 +0800 Sleep               \tEntering Sleep state due to 'Sleep Service Back to Sleep':TCPKeepAlive=active Using AC (Charge:100%) 960 secs",
  "2026-11-25 21:54:49 +0800 DarkWake            \tDarkWake from Deep Idle [CDNP] : due to RTC/Maintenance Using AC (Charge:100%) 30 secs",
  "2026-11-25 21:55:19 +0800 Sleep               \tEntering Sleep state due to 'Sleep Service Back to Sleep':TCPKeepAlive=active Using AC (Charge:100%) 398 secs",
  "2026-11-25 22:01:57 +0800 DarkWake            \tDarkWake from Deep Idle [CDNP] : due to EC.LidOpen Using AC (Charge:100%) 2 secs",
  "2026-11-25 22:02:01 +0800 Wake                \tDarkWake to FullWake from Deep Idle [CDNVA] : due to UserActivity",
].join('\n')
const at = (hms) => Date.parse(`2026-11-25T${hms}+08:00`)

test('every Sleep → (Wake|DarkWake) is its own span, Back to Sleep included', () => {
  const spans = parseSleeps(LOG)
  console.log(spans.map((s) => `${new Date(s.at).toISOString()} → ${new Date(s.until).toISOString()} (${(s.until - s.at) / 1000} s)`).join('\n'))
  assert.deepEqual(spans.slice(0, 3), [
    { at: at('21:23:18'), until: at('21:38:47'), dark: true },
    { at: at('21:38:49'), until: at('21:54:49'), dark: true },
    { at: at('21:55:19'), until: at('22:01:57'), dark: true },
  ])
})

test('a drift across the cycles is all sleep, none blocked', () => {
  const spans = parseSleeps(LOG)
  for (const [from, to] of [['21:23:19', '21:38:48'], ['21:38:49', '21:54:50'], ['21:55:20', '22:01:58']]) {
    const f = at(from), t = at(to)
    const blocked = t - f - 1000 - sleptWithin(spans, f, t)
    assert.ok(blocked <= 0, `${from}–${to} blocked ${blocked} ms`)
  }
})

test('the incident lines alone end in DarkWake: still dark, not awake', async () => {
  const spans = parseSleeps(LOG.split('\n').slice(1, 7).join('\n'))
  assert.equal(spans.length, 3)
  assert.equal(spans.at(-1).dark, true)
})
