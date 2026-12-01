import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resetDue } from '../src/renderer/src/data/pdf-selection.ts'
import { glideMoved } from '../src/renderer/src/data/scroll-glide.ts'

test('a text layer already at rest is not touched again', () => {
  assert.equal(resetDue(false, true, false), false)
  assert.equal(resetDue(true, true, false), true)
  assert.equal(resetDue(false, false, false), true)
  assert.equal(resetDue(false, true, true), true)
})
test('a glide that no longer moves the scroll stops', () => {
  assert.equal(glideMoved(100, 100), false)
  assert.equal(glideMoved(100, 100.2), false)
  assert.equal(glideMoved(100, 101), true)
})
