import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error TS5097: node --test needs the .ts extension
import { replaced, settled, started, wants } from './shared-slots.ts'

test('an empty key is fetched', () => assert.equal(wants(undefined, 1), true))
test('a loading key is not fetched again, whatever the epoch', () => assert.equal(wants(started(undefined, 1), 2), false))
test('a fetched key waits for the next epoch', () => {
  const s = settled(started(undefined, 1), { value: 'a' })
  assert.equal(wants(s, 1), false)
  assert.equal(wants(s, 2), true)
})
test('ten mounts in one epoch make one fetch', () => {
  let slot
  let fetches = 0
  for (let i = 0; i < 10; i++) if (wants(slot, 1)) (slot = started(slot, 1)), fetches++
  assert.equal(fetches, 1)
})
test('an unchanged reply keeps the value object', () => {
  const s = settled(started(undefined, 1), { value: { a: [1] } })
  const again = settled(started(s, 2), { value: { a: [1] } })
  assert.equal(again.value, s.value)
  assert.equal(settled(again, { value: { a: [1] } }), again)
})
test('an error keeps the last value', () => {
  const s = settled(settled(started(undefined, 1), { value: 'a' }), { error: 'down' })
  assert.equal(s.value, 'a')
  assert.equal(s.error, 'down')
})
test('a reply from a change replaces the value and clears the error', () => {
  const s = replaced(settled(started(undefined, 1), { error: 'x' }), 'b', 1)
  assert.equal(s.value, 'b')
  assert.equal(s.error, null)
})
