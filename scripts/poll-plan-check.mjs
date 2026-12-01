import assert from 'node:assert/strict'
import { chatsPaceMs, sharedEveryMs, CHATS_POLL_MS, CHATS_IDLE_POLL_MS } from '../src/renderer/src/data/poll-plan.ts'
import { versionOf, ifChangedReply } from '../src/backend/poll-version.ts'
assert.equal(chatsPaceMs(0, true), CHATS_POLL_MS)
assert.equal(chatsPaceMs(59_999, true), 3000)
assert.equal(chatsPaceMs(60_000, true), CHATS_IDLE_POLL_MS)
assert.equal(chatsPaceMs(0, false), 10_000)
assert.equal(sharedEveryMs([]), null)
assert.equal(sharedEveryMs([3000, 3000, 60000, NaN, 0]), 3000)
const seen = new WeakMap(); const v = [{ id: 'a' }]
const a = versionOf(v, seen); assert.equal(versionOf(v, seen), a)
assert.notEqual(versionOf([{ id: 'b' }], seen).hash, a.hash)
assert.deepEqual(ifChangedReply(a, a.hash, v), { hash: a.hash })
assert.deepEqual(ifChangedReply(a, 'old', v), { hash: a.hash, bytes: a.json.length, value: v })
assert.ok((30 * 60_000) / chatsPaceMs(120_000, true) < 300)
console.log('ok')
