import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error TS5097: node --test needs the .ts extension
import { coldBlocked, COLD_REASON } from './cold-actions.ts'

test('tail-read messages block index-addressed actions', () => {
  assert.equal(coldBlocked({ cold: 'true' }), COLD_REASON)
})

test('fully parsed messages allow them', () => {
  assert.equal(coldBlocked({}), undefined)
})
