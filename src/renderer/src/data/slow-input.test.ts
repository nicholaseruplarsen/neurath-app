import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error TS5097: node --test needs the .ts extension
import { slowInput } from './slow-input.ts'
// @ts-expect-error TS5097: node --test needs the .ts extension
import { keepable } from './keepable.ts'

test('his slow click is pinned', () => {
  assert.equal(slowInput({ t: 1, k: 'c', a: 'Board', tv: 900 }, 500)?.ms, 900)
})

test('a slow agent ui.* action is not pinned, by label or by its calls', () => {
  assert.equal(slowInput({ t: 1, k: 'r', a: 'board', tv: 1900, c: [['ui.openBoard', 0, 5]] }, 500), null)
  assert.equal(slowInput({ t: 1, k: 'c', a: 'ui.openBoard', tv: 1900 }, 500), null)
})

test('only small, real answers are kept', () => {
  assert.equal(keepable(null), null)
  assert.equal(keepable({ ok: true }), '{"ok":true}')
  assert.equal(keepable({ big: 'x'.repeat(50) }, 20), null)
})
