import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mountPrefetch, sidePaneChat, transcriptChat } from '../src/renderer/src/data/chat-mount.ts'

test('a fixed pane warms its own chat, the centre pane warms the centre', () => {
  assert.equal(transcriptChat('a', 'b'), 'a')
  assert.equal(transcriptChat(undefined, 'b'), 'b')
  assert.equal(transcriptChat(undefined, null), null)
})

test('a mount prefetches once per chat, again only when the chat changes', () => {
  assert.equal(mountPrefetch(null, 'a'), 'a')
  assert.equal(mountPrefetch('a', 'a'), null)
  assert.equal(mountPrefetch('a', 'b'), 'b')
  assert.equal(mountPrefetch('a', null), null)
})

test('the side pane toggle warms its chat only when opening', () => {
  assert.equal(sidePaneChat(false, 'a'), 'a')
  assert.equal(sidePaneChat(true, 'a'), null)
  assert.equal(sidePaneChat(false, null), null)
})
