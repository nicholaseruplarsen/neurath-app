import { test } from 'node:test'
import assert from 'node:assert/strict'
import { envelope, envelopeSender } from '../src/shared/envelope.ts'
import { memberLine } from '../src/shared/group-chat.ts'

const KEN = 'fd68aa3b-a5c5-4470-8c33-da1b05828996'
const DON = 'fc15b7a5-7e68-4a48-b78d-630b17ace058'
const names = {
  'd6d978ac-e1c9-480f-ac1b-778c09abe2aa': { name: 'Ken', hue: 1, model: 'Opus 5.5' },
  '49e53f8e-8d74-42f8-a221-81cf239a4ace': { name: 'Don', hue: 2, model: 'Opus 5.5' },
  [KEN]: { name: 'Ken', hue: 1, model: 'Haiku 5.5' },
  [DON]: { name: 'Don', hue: 2, model: 'Gemini 4 Neon' }
}
const at = '2026-11-24T10:05:43Z'
const label = (line) => envelopeSender(envelope(line), names)

test('a group reply names its own member and model, not an archived chat with the same name', () => {
  const ken = label(memberLine({ who: KEN, name: 'Ken', model: 'Haiku 5.5', text: 'A phone hook.', at }))
  const don = label(memberLine({ who: DON, name: 'Don', model: 'Gemini 4 Neon', text: 'A PSU jumper.', at }))
  assert.deepEqual([ken.id, ken.agent.model], [KEN, 'Haiku 5.5'])
  assert.deepEqual([don.id, don.agent.model], [DON, 'Gemini 4 Neon'])
})

test('the model a reply was written with wins over the chat’s current one', () => {
  assert.equal(label(memberLine({ who: KEN, name: 'Ken', model: 'Sonnet 5.5', text: 'Earlier reply.', at })).agent.model, 'Sonnet 5.5')
})

test('a reply known only by a shared name shows no model rather than another chat’s', () => {
  assert.equal(label('<agent-message from="Ken" doing="Haiku 5.5">\nOld line.\n</agent-message>').agent.model, null)
})

test('a name only one chat has still shows that chat’s model', () => {
  assert.equal(envelopeSender(envelope('<agent-message from="Ken">\nHi.\n</agent-message>'), { [KEN]: names[KEN] }).agent.model, 'Haiku 5.5')
})
