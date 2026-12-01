import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyState, joinOrStart, readKey, remember, settle, sameVersion, freshKept, FRESH_MS } from '../src/renderer/src/data/file-read-core.ts'

test('two reads of one file while the first runs start one call', () => {
  const s = emptyState()
  let calls = 0
  const k = readKey(false, '/r', 'a.ts')
  const a = joinOrStart(s, k, () => ({ n: ++calls }))
  const b = joinOrStart(s, k, () => ({ n: ++calls }))
  assert.equal(calls, 1)
  assert.equal(a.promise, b.promise)
  assert.deepEqual([a.started, b.started], [true, false])
  settle(s, k, a.promise)
  joinOrStart(s, k, () => ({ n: ++calls }))
  assert.equal(calls, 2)
})

test('mac and devbox copies of a path are different files', () => {
  assert.notEqual(readKey(false, '/r', 'a'), readKey(true, '/r', 'a'))
})

test('an unchanged mtime keeps the kept content; a new mtime replaces it; errors are not kept', () => {
  const s = emptyState()
  const k = 'k'
  const v1 = { ok: true, kind: 'text', text: 'x', size: 1, truncated: false, mtime: 5 }
  assert.equal(remember(s, k, v1), v1)
  assert.equal(remember(s, k, { ...v1, srvMs: 3 }), v1)
  const v2 = { ...v1, text: 'y', mtime: 6 }
  assert.equal(remember(s, k, v2), v2)
  remember(s, k, { ok: false, error: 'gone' })
  assert.equal(s.last.get(k), v2)
  assert.equal(sameVersion(undefined, v1), false)
})

test('content read moments ago counts as fresh; older content needs a read', () => {
  const s = emptyState()
  const c = { ok: true, kind: 'binary', size: 1, mtime: 1 }
  assert.equal(freshKept(s, 'k', 0), undefined)
  remember(s, 'k', c, 64, 1000)
  assert.equal(freshKept(s, 'k', 1000 + FRESH_MS), c)
  assert.equal(freshKept(s, 'k', 1001 + FRESH_MS), undefined)
})

test('keeps at most KEEP files, dropping the oldest', () => {
  const s = emptyState()
  for (let i = 0; i < 5; i++) remember(s, `f${i}`, { ok: true, kind: 'binary', size: 1, mtime: i }, 3)
  assert.deepEqual([...s.last.keys()], ['f2', 'f3', 'f4'])
})
