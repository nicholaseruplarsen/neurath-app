import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickForward } from '../src/shared/forward-pick.ts'

const morgan = { text: 'Here is the plan for the paper.', from: 'Morgan', at: '2026-11-22T09:20:00Z' }
const mine = { role: 'user', body: 'Perhaps we can also have a "transformer" diagram', time: '2026-11-22T09:28:11Z' }

test('an index pointing at another message sends the clicked one, with its sender and time', () => {
  assert.deepEqual(pickForward(mine, morgan), { text: morgan.text, from: 'Morgan', at: morgan.at, matched: false })
})
test('a forwarded user message is labelled as Owner’s even if the window said otherwise', () => {
  const r = pickForward(mine, { text: mine.body, from: 'Morgan', at: null })
  assert.equal(r.from, 'Owner')
  assert.equal(r.at, mine.time)
})
test('a matching agent item keeps the agent’s name and the item’s full text', () => {
  const r = pickForward({ role: 'assistant', body: morgan.text + '\n\nMore.', time: morgan.at }, morgan)
  assert.deepEqual(r, { text: morgan.text + '\n\nMore.', from: 'Morgan', at: morgan.at, matched: true })
})
test('an assistant item never takes Owner’s label', () => {
  assert.equal(pickForward({ role: 'assistant', body: 'x' }, { text: 'x', from: 'Owner' }).from, 'An agent')
})
test('no item: the clicked message as is', () => {
  assert.deepEqual(pickForward(null, morgan), { ...morgan, matched: false })
})
