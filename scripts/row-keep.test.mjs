import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keepRows } from '../src/renderer/src/data/row-keep.ts'

const row = (key, text, extra = {}) => ({ key, item: { kind: 'message', text }, execution: 'idle', live: false, ...extra })

test('a poll that changes nothing hands back the same rows, so no row re-renders', () => {
  const prev = [row('i:1', 'a'), row('i:2', 'b')]
  assert.equal(keepRows(prev, [row('i:1', 'a'), row('i:2', 'b')]), prev)
})
test('a streaming reply changes only its own row', () => {
  const prev = [row('i:1', 'a'), row('i:2', 'b')]
  const next = keepRows(prev, [row('i:1', 'a'), row('i:2', 'b and more')])
  assert.equal(next[0], prev[0])
  assert.notEqual(next[1], prev[1])
  assert.equal(next[1].item.text, 'b and more')
})
test('a new row, a running tool turning idle, and a first list are new', () => {
  const prev = [row('i:1', 'a', { execution: 'running' })]
  const next = keepRows(prev, [row('i:1', 'a'), row('i:2', 'c')])
  assert.notEqual(next[0], prev[0])
  assert.equal(next.length, 2)
  const first = [row('i:1', 'a')]
  assert.equal(keepRows(null, first), first)
})

import { keepById } from '../src/renderer/src/data/row-keep.ts'
test('sidebar rows keep their object while unchanged, so a poll re-renders only the row that changed', () => {
  const prev = [{ id: 'a', latest: 'x' }, { id: 'b', latest: 'y' }]
  const next = keepById(prev, [{ id: 'b', latest: 'y2' }, { id: 'a', latest: 'x' }])
  assert.equal(next[1], prev[0])
  assert.notEqual(next[0], prev[1])
  assert.deepEqual(next.map((r) => r.id), ['b', 'a'])
})
