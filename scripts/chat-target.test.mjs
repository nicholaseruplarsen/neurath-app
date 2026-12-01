import { test } from 'node:test'
import assert from 'node:assert/strict'
import { harnessChatId } from '../src/renderer/src/data/chat-target.ts'

const chats = [
  { id: 'chat-a', transcriptId: 'tx-a' },
  { id: 'chat-b' },
  { id: 'chat-c', transcriptId: 'tx-c', archived: true },
  { id: 'cx', provider: 'codex' }
]

test('a session id resolves to the harness chat that owns its transcript', () => assert.equal(harnessChatId(chats, 'claude-code', 'tx-a'), 'chat-a'))
test('a chat id resolves to itself', () => {
  assert.equal(harnessChatId(chats, 'claude-code', 'chat-b'), 'chat-b')
  assert.equal(harnessChatId(chats, 'claude-code', 'chat-a'), 'chat-a')
})
test('archived, unknown and non-claude sessions stay on the session route', () => {
  assert.equal(harnessChatId(chats, 'claude-code', 'tx-c'), null)
  assert.equal(harnessChatId(chats, 'claude-code', 'nope'), null)
  assert.equal(harnessChatId(chats, 'codex', 'cx'), null)
  assert.equal(harnessChatId(null, 'claude-code', 'chat-b'), null)
})
