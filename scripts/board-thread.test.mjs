import { test } from 'node:test'
import assert from 'node:assert/strict'
import { threadOf, threadSeed, threadKey, viewsSeed } from '../src/shared/board-thread.ts'

const task = (id, lastPost = null) => ({ id, title: id, column: 'todo', lastPost })
const post = (id, channel, thread) => ({ id, at: '2026-11-22T00:00:00Z', channel, thread, from: { id: 'a', name: 'A', harness: 'cli' }, kind: 'message', body: id })

test('threadOf keeps only this channel and ticket, and unfired schedules', () => {
  const posts = [post('p1', 'c', 'T-1'), post('p2', 'c', 'T-2'), post('p3', 'd', 'T-1'), post('p4', 'c', 'T-1')]
  const sched = [{ id: 's1', channel: 'c', thread: 'T-1' }, { id: 's2', channel: 'c', thread: 'T-1', firedAt: 'x' }]
  const v = threadOf([task('T-1'), task('T-2')], posts, sched, 'c', 'T-1')
  assert.equal(v.task.id, 'T-1')
  assert.deepEqual(v.posts.map((p) => p.id), ['p1', 'p4'])
  assert.deepEqual(v.schedules.map((s) => s.id), ['s1'])
})

test('threadOf caps posts at the newest 300 and gives null for a missing task', () => {
  const posts = Array.from({ length: 350 }, (_, i) => post(`p${i}`, 'c', 'T-1'))
  const v = threadOf([], posts, [], 'c', 'T-1')
  assert.equal(v.task, null)
  assert.equal(v.posts.length, 300)
  assert.equal(v.posts[0].id, 'p50')
})

test('threadSeed shows the row task with its last reply before the thread loads', () => {
  const p = post('last', 'c', 'T-1')
  assert.deepEqual(threadSeed(task('T-1', p)), { task: task('T-1', p), posts: [p], schedules: [] })
  assert.deepEqual(threadSeed(task('T-2')).posts, [])
})

test('threadKey is the key useBoardThread polls under', () => assert.equal(threadKey('c', 'T-1'), 'board.thread:c:T-1'))

test('viewsSeed needs every board cached', () => {
  const cache = new Map([['a', 1], ['b', 2]])
  assert.deepEqual(viewsSeed(['a', 'b'], (b) => cache.get(b)), [1, 2])
  assert.equal(viewsSeed(['a', 'z'], (b) => cache.get(b)), undefined)
  assert.deepEqual(viewsSeed([], () => undefined), [])
})
