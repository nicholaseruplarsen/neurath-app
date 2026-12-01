import { test } from 'node:test'
import assert from 'node:assert/strict'
import { swrStep, keepNewest, swrCache } from '../src/shared/swr.ts'
import { sliceAt, SLICE_ROOM_MS } from '../src/renderer/src/data/pdf-render.ts'
import { pageRenders } from '../src/renderer/src/data/frame-split.ts'

test('swrStep: miss, fresh, stale', () => {
  assert.equal(swrStep(undefined, 10, 5), 'miss')
  assert.equal(swrStep({ at: 8, value: 1 }, 10, 5), 'fresh')
  assert.equal(swrStep({ at: 0, value: 1 }, 10, 5), 'stale')
})

test('keepNewest drops the oldest', () => {
  const m = new Map([['a', 1], ['b', 2], ['c', 3]])
  keepNewest(m, 2)
  assert.deepEqual([...m.keys()], ['b', 'c'])
})

test('swrCache: the first read waits, a stale read answers at once and refreshes once', async () => {
  let t = 0
  let calls = 0
  let release = () => {}
  const c = swrCache(100, 10, () => t)
  assert.equal(await c.get('k', async () => ++calls), 1)
  t = 500
  const slow = () => new Promise((r) => (release = () => r(++calls)))
  assert.equal(await c.get('k', slow), 1, 'stale answers with the kept value')
  assert.equal(await c.get('k', slow), 1, 'a second stale read joins the same refresh')
  release()
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(calls, 2)
  assert.equal(await c.get('k', slow), 2, 'the refresh lands')
})

test('swrCache: a failed refresh keeps the old value', async () => {
  let t = 0
  const c = swrCache(100, 10, () => t)
  await c.get('k', async () => 'a')
  t = 500
  assert.equal(await c.get('k', async () => Promise.reject(new Error('down'))), 'a')
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(await c.get('k', async () => 'b'), 'a')
})

test('sliceAt: input pending or a thin idle turn waits', () => {
  assert.equal(sliceAt(true, 50), 'wait')
  assert.equal(sliceAt(false, SLICE_ROOM_MS - 1), 'wait')
  assert.equal(sliceAt(false, SLICE_ROOM_MS), 'run')
  assert.equal(sliceAt(false, null), 'run', 'idle timeout runs so a render never starves')
})

test('pageRenders counts in-flight draws and never goes negative', () => {
  pageRenders.start()
  pageRenders.start()
  pageRenders.end()
  assert.equal(pageRenders.now(), 1)
  pageRenders.end()
  pageRenders.end()
  assert.equal(pageRenders.now(), 0)
})
