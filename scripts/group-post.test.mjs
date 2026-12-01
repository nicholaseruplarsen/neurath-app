import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyGroup, groupByRef, nextAsk, ownerSaid, postedToGroup } from '../src/shared/group-chat.ts'

const MARY = '45efb2a3-f6b1-46f7-bc10-b3048385b812'
const SATOSHI = 'd5f65475-4eb7-4116-a065-a9ca1a5ac93b'
const LEAD = '385e1f08-4efe-4bb3-aea6-640a46a6052b'
const G = '125782f6-e0bf-4dbd-9a6d-778001a17fe5'
const at = '2026-12-01T10:00:00Z'
const members = [{ id: MARY, name: 'Mary', model: 'Opus 5.5' }, { id: SATOSHI, name: 'Satoshi', model: 'Gemini 4 Neon' }]

test('an agent outside the group posts: both members get a turn, each shown the post under the agent’s name', () => {
  const s = postedToGroup(emptyGroup(G, [MARY, SATOSHI]), { who: LEAD, name: 'Harness', model: null, text: 'Build it.', at })
  assert.deepEqual(s.queue, [MARY, SATOSHI])
  const ask = nextAsk(s, 'Vector editor', members)
  assert.equal(ask.to, MARY)
  assert.match(ask.text, /\*\*Harness:\*\* Build it\./)
})

test('a member posting does not ask itself', () => {
  assert.deepEqual(postedToGroup(emptyGroup(G, [MARY, SATOSHI]), { who: MARY, name: 'Mary', model: null, text: 'Hi', at }).queue, [SATOSHI])
})

test('Owner posting still asks every member', () => {
  assert.deepEqual(ownerSaid(emptyGroup(G, [MARY, SATOSHI]), 'Go', at).queue, [MARY, SATOSHI])
})

test('a group is found by id, id start or title; plain agents and archived groups are not', () => {
  const chats = [{ id: G, title: 'Vector editor', group: [MARY, SATOSHI] }, { id: MARY, title: 'Tauri' }, { id: 'aaaaaaaa-0', title: 'Old', group: [MARY], archived: true }]
  assert.equal(groupByRef(chats, G)?.id, G)
  assert.equal(groupByRef(chats, '125782f6')?.id, G)
  assert.equal(groupByRef(chats, 'vector editor')?.id, G)
  assert.equal(groupByRef(chats, 'Mary'), null)
  assert.equal(groupByRef(chats, MARY), null)
  assert.equal(groupByRef(chats, 'Old'), null)
})
