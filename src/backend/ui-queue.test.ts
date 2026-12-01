import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error TS5097: node --test needs the .ts extension
import { bestWindow, UiQueue } from './ui-queue.ts'

test('bestWindow prefers visible, then most recently focused; held calls stay fresh', () => {
  const a = { window: 'a', visible: false, focusedAt: 9, seen: 0 }
  const b = { window: 'b', visible: true, focusedAt: 1, seen: 0 }
  assert.equal(bestWindow([a, b], new Set(['a', 'b']), 100_000), 'b')
  assert.equal(bestWindow([a, b], new Set(['a']), 100_000), 'a')
  assert.equal(bestWindow([a, b], new Set(), 100_000), null)
})

test('a held ui.next answers as soon as a job is queued', async () => {
  const q = new UiQueue(5_000)
  const held = q.next({ window: 'w', visible: true, focusedAt: 1 })
  const t0 = Date.now()
  const ran = q.run('ui.openView', ['x'])
  const job = await held
  assert.equal(job?.action, 'ui.openView')
  assert.ok(Date.now() - t0 < 50)
  q.done(job!.id, true, 'ok')
  assert.equal(await ran, 'ok')
})

test('the job goes to the visible window even when a hidden one is also held', async () => {
  const q = new UiQueue(200)
  const hidden = q.next({ window: 'h', visible: false, focusedAt: 9 })
  const shown = q.next({ window: 's', visible: true, focusedAt: 1 })
  void q.run('ui.openView', [])
  assert.equal((await shown)?.action, 'ui.openView')
  assert.equal(await hidden, null)
})

test('an empty ui.next answers null after the hold', async () => {
  const q = new UiQueue(30)
  assert.equal(await q.next({ window: 'w', visible: true, focusedAt: 1 }), null)
})
