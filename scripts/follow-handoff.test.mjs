import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'follow-handoff-'))
mkdirSync(join(home, '.neurath'))
process.env.HOME = home
process.env.HARNESS_BRIDGE_FILE = join(home, 'bridge.json')

const { FOLLOW_POLL_MS, SCREEN_STALE_MS, deliverNow, handoffText, parseHandoff } = await import('./deliver-guard.mjs')
const { freshPresence, presence } = await import('./window-presence.mjs')
const { handoffFor } = await import('./live.mjs')

test('a screen read as old as the follow poll is still trusted', () => {
  assert.ok(SCREEN_STALE_MS > FOLLOW_POLL_MS, 'SCREEN_STALE_MS must stay above FOLLOW_POLL_MS')
  const now = 1e12
  const d = deliverNow({ screen: 'wr-overview', notesFloat: false, screenAt: now - FOLLOW_POLL_MS, idleMs: 5_000, locked: false }, now)
  assert.notEqual(d.kind, 'unknown')
})

test('freshPresence awaits a new screen read on every 60 s tick; presence() alone returns the old one', async () => {
  let n = 0
  const srv = createServer((_q, r) => r.end(JSON.stringify({ ok: true, value: { screen: n++ ? 'wr-overview' : 'learn', notesFloat: false } })))
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok))
  writeFileSync(process.env.HARNESS_BRIDGE_FILE, JSON.stringify({ port: srv.address().port, token: 't', pid: process.pid }))
  try {
    assert.equal(presence().screen, null, 'presence() does not wait')
    const ticks = []
    for (let i = 0; i < 3; i++) {
      const p = await freshPresence(0)
      const d = deliverNow(p, Date.now())
      ticks.push(`${p.screen}:${d.kind}`)
      console.log(`tick ${i}: screen=${p.screen} age=${Date.now() - p.screenAt} ms guard=${d.kind}`)
    }
    assert.ok(ticks.every((t) => !t.endsWith(':unknown')), ticks.join(', '))
    assert.equal(ticks[1].split(':')[0], 'wr-overview')
  } finally {
    srv.close()
  }
})

test('handoff marker: parsed only when fresh and well formed', () => {
  const now = Date.parse('2026-12-01T12:00:00Z')
  assert.equal(parseHandoff('', now), null)
  assert.equal(parseHandoff('{"force":true,"sha":"zz"}', now), null)
  assert.equal(parseHandoff(handoffText('abc1234', 1, 'x', now - 16 * 60_000), now), null)
  assert.equal(parseHandoff(handoffText('abc1234', 1, 'x', now), now).sha, 'abc1234')
})

test('an Iterate ship fast-forwards dev past the idle guard before the mirror goes', () => {
  const g = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim()
  const origin = join(home, 'origin')
  const dev = join(home, 'dev')
  mkdirSync(origin)
  g(origin, 'init', '-q', '-b', 'dev')
  writeFileSync(join(origin, 'a'), '1')
  g(origin, 'add', '.')
  g(origin, 'commit', '-qm', 'one')
  execFileSync('git', ['clone', '-q', '-b', 'dev', origin, dev])
  writeFileSync(join(origin, 'a'), '2')
  g(origin, 'commit', '-qam', 'shipped from Iterate (#1429)')
  const head = g(origin, 'rev-parse', 'HEAD')
  g(dev, 'fetch', '-q', 'origin', 'dev')
  writeFileSync(join(home, '.neurath', 'follow-now'), '')
  assert.equal(handoffFor(dev), null, 'an ordinary ship keeps the idle guard')
  writeFileSync(join(home, '.neurath', 'follow-now'), handoffText(head, 1429, 'Iterate ship #1429'))
  const h = handoffFor(dev)
  assert.equal(h?.sha, head, 'Iterate ship bypasses the guard while dev lacks it')
  console.log(`handoff: dev ${g(dev, 'rev-parse', '--short', 'HEAD')} behind ${head.slice(0, 7)} -> bypass guard (${h.why})`)
  g(dev, 'merge', '-q', '--ff-only', 'origin/dev')
  assert.equal(handoffFor(dev), null, 'spent once dev has it')
})
