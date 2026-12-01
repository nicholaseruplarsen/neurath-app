import { test } from 'node:test'
import assert from 'node:assert/strict'
import { restartDue } from './backend-gate.mjs'

const s = 1000
const opts = { gapMs: 600 * s, quietMs: 60 * s, maxWaitMs: 300 * s }

test('nothing pending: due when the gap since the last restart is over', () => {
  assert.equal(restartDue({ ...opts, restartedAt: 0, first: 0, last: 0 }), 600 * s)
})

test('a lone save long after the last restart waits only for the quiet period', () => {
  assert.equal(restartDue({ ...opts, restartedAt: 0, first: 3600 * s, last: 3600 * s }), 3660 * s)
})

test('a burst of saves goes in as one restart, a quiet period after the last save', () => {
  assert.equal(restartDue({ ...opts, restartedAt: 0, first: 3600 * s, last: 3700 * s }), 3760 * s)
})

test('a steady trickle of saves is capped at the max wait from the first', () => {
  assert.equal(restartDue({ ...opts, restartedAt: 0, first: 3600 * s, last: 3890 * s }), 3900 * s)
})

test('the gap since the last restart still holds a batch back', () => {
  assert.equal(restartDue({ ...opts, restartedAt: 3500 * s, first: 3600 * s, last: 3600 * s }), 4100 * s)
})
