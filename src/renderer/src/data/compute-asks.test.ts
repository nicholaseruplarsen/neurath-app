import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { InboxRow } from '../../../shared/inbox'
// @ts-expect-error TS5097: node --test needs the .ts extension
import { computeAsks } from './compute-asks.ts'

const row = (o: Record<string, unknown>): InboxRow => ({ id: 'a', name: 'Jim', hue: 0, model: null, kind: 'task', role: 'SWE', doing: 'caps', latest: null, unread: 0, state: 'idle', scope: null, group: 'Compute', cwd: null, at: '2026-11-23T10:00:00Z', ...o }) as InboxRow
const jim = 'Still waiting on you. The change is ready on branch caps. Type "ok raise morgan to $28" here? Waits: spend'

test('needs_you Compute task gives its question and Waits tag', () => {
  const r = computeAsks([row({ state: 'needs_you', latest: { text: jim, at: '2026-11-23T11:53:00Z', mine: true } })])
  assert.deepEqual(r, [{ id: 'a', name: 'Jim', question: 'Type "ok raise morgan to $28" here?', waits: 'spend', at: '2026-11-23T11:53:00Z' }])
})

test('idle task whose last message carries Waits counts', () => {
  assert.equal(computeAsks([row({ latest: { text: jim, at: 'x', mine: true } })]).length, 1)
})

test('answered (last message is his) and plain idle tasks do not count', () => {
  assert.deepEqual(computeAsks([row({ latest: { text: 'yes', at: 'x', mine: false } }), row({ id: 'b' })]), [])
})

test('other groups, orchestrators and archived chats are left out', () => {
  const ask = { state: 'needs_you', latest: { text: jim, at: 'x', mine: true } }
  assert.deepEqual(computeAsks([row({ ...ask, group: 'Harness' }), row({ ...ask, kind: 'orchestrator' }), row({ ...ask, archived: true })]), [])
})

test('needs_you without a message falls back to what it is doing; newest first', () => {
  const r = computeAsks([row({ state: 'needs_you', at: '2026-11-23T09:00:00Z' }), row({ id: 'b', state: 'needs_you', latest: { text: 'Rent a 5090?', at: '2026-11-23T12:00:00Z', mine: true } })])
  assert.deepEqual(r.map((a: { question: string; waits: string | null }) => [a.question, a.waits]), [['Rent a 5090?', null], ['caps', null]])
})

test('null rows', () => assert.deepEqual(computeAsks(null), []))

test('done tasks are left out even with a Waits tag', () => {
  assert.deepEqual(computeAsks([row({ state: 'done', latest: { text: 'Ok? Waits: spend', at: 'x', mine: true } })]), [])
})
