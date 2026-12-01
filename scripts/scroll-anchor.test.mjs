import { test } from 'node:test'
import assert from 'node:assert/strict'
import { anchorDue, ANCHOR_EVERY_MS, firstBelow } from '../src/renderer/src/data/scroll-anchor.ts'

test('firstBelow finds the first row whose bottom clears the top, reading log n rows', () => {
  const bottoms = [10, 50, 90, 130, 170]
  let reads = 0
  const at = (i) => (reads++, bottoms[i])
  assert.equal(firstBelow(bottoms.length, at, 60), 2)
  assert.ok(reads <= 3)
  assert.equal(firstBelow(bottoms.length, (i) => bottoms[i], -100), 0)
  assert.equal(firstBelow(bottoms.length, (i) => bottoms[i], 500), 5)
  assert.equal(firstBelow(0, () => 0, 0), 0)
})

test('mid-scroll frames reuse the anchor; the first read, a stale one and scrollend read again', () => {
  assert.equal(anchorDue(undefined, 0, false), true)
  assert.equal(anchorDue(1000, 1016, false), false)
  assert.equal(anchorDue(1000, 1000 + ANCHOR_EVERY_MS, false), true)
  assert.equal(anchorDue(1000, 1016, true), true)
})
