import assert from 'node:assert/strict'
import { headerPoll, holdsContent } from '../src/renderer/src/data/journal-filter.ts'
for (const k of ['link.path', 'link.macRoute', 'link.path:x', 'tickets.list:a', 'graph:1', 'agent.outbox:95d61277-0000-0000-0000-000000000000']) assert.ok(headerPoll(k), k)
for (const k of ['linkx.path', 'agent.view:abc', 'link', 'tickets.lister:a']) assert.ok(!headerPoll(k), k)
assert.equal(holdsContent({ chat: true, e: { ch: '95d61277-0000-0000-0000-000000000000' } }, 'link.path'), false)
assert.equal(holdsContent({ chat: false, e: {} }, 'link.path'), false)
assert.equal(holdsContent({ chat: false, e: {} }, 'agent.view:x'), true)
assert.equal(holdsContent({ chat: false, e: {} }, 'agent.outbox:x'), false)
console.log('ok')
