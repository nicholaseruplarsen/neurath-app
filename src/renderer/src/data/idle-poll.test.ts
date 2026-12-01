import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error TS5097: node --test needs the .ts extension
import { idlePollDue, polledChatOf, chatStamps } from './idle-poll.ts'

const base = { hidden: false, idleMs: 0, open: false, stamp: 'a', lastStamp: 'a', sinceRunMs: 1000 }

test('polls at the normal rate while he is active', () => {
  assert.equal(idlePollDue(base), true)
})

test('never polls a hidden window', () => {
  assert.equal(idlePollDue({ ...base, hidden: true }), false)
  assert.equal(idlePollDue({ ...base, hidden: true, stamp: 'b' }), false)
})

test('idle: an unchanged chip waits thirty minutes, the open chat one minute', () => {
  const idle = { ...base, idleMs: 120_000 }
  assert.equal(idlePollDue(idle), false)
  assert.equal(idlePollDue({ ...idle, sinceRunMs: 1_799_000 }), false)
  assert.equal(idlePollDue({ ...idle, sinceRunMs: 1_800_000 }), true)
  assert.equal(idlePollDue({ ...idle, open: true, sinceRunMs: 59_000 }), false)
  assert.equal(idlePollDue({ ...idle, open: true, sinceRunMs: 60_000 }), true)
})

test('idle: the open chat follows every change, a changed chip at most every three minutes', () => {
  const changed = { ...base, idleMs: 120_000, stamp: 'b' }
  assert.equal(idlePollDue({ ...changed, open: true }), true)
  assert.equal(idlePollDue({ ...changed, sinceRunMs: 179_000 }), false)
  assert.equal(idlePollDue({ ...changed, sinceRunMs: 180_000 }), true)
})

test('idle: a chat missing from agent.chats falls back to the slow rate', () => {
  assert.equal(idlePollDue({ ...base, idleMs: 120_000, stamp: undefined, lastStamp: undefined }), false)
})

test('poll keys name their chat', () => {
  assert.equal(polledChatOf('graph:claude-code:abc-1'), 'abc-1')
  assert.equal(polledChatOf('chat-status:claude-code:abc-1'), 'abc-1')
  assert.equal(polledChatOf('agent.chats'), null)
  assert.equal(polledChatOf('graph.active:true'), null)
})

test('stamps change only when the entry does', () => {
  assert.equal(chatStamps([{ id: 'x', t: 1 } as never]).get('x'), chatStamps([{ id: 'x', t: 1 } as never]).get('x'))
  assert.notEqual(chatStamps([{ id: 'x', t: 1 } as never]).get('x'), chatStamps([{ id: 'x', t: 2 } as never]).get('x'))
})
