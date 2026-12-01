import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error TS5097: node --test needs the .ts extension
import { ACP_SPARE_MAX_MS, EMPTY_FOLD, acpReply, acpSpareKey, acpSpareUsable, foldUpdate } from './acp-core.ts'

const chunk = (sessionUpdate: string, text: string) => ({ sessionUpdate, content: { type: 'text', text } }) as any
const fold = (...u: any[]) => u.reduce((f, x) => foldUpdate(f, x, '2026-12-01T00:00:00Z'), EMPTY_FOLD)

test('Gemini’s thinking never shows; its tool steps and answer do', () => {
  const thinking = fold(chunk('agent_thought_chunk', 'Planning '), chunk('agent_thought_chunk', 'the  answer'))
  assert.equal(acpReply(thinking.steps, '/w').text, '')
  const answered = foldUpdate(thinking, chunk('agent_message_chunk', '4'), '')
  assert.equal(acpReply(answered.steps, '/w').text, '4')
  const more = foldUpdate(answered, chunk('agent_thought_chunk', 'next'), '')
  assert.equal(acpReply(more.steps, '/w').text, '4')
})

const shape = { command: 'agy', argv: ['acp'], cwd: '/w', dirs: ['/a'], mcp: [], model: 'gemini-4-neon', session: 's1' }
const key = acpSpareKey(shape)

test('a warm agy is used only for the same session, model, folders and tools', () => {
  assert.equal(acpSpareKey({ ...shape }), key)
  for (const change of [{ session: 's2' }, { session: undefined }, { model: 'other' }, { cwd: '/x' }, { dirs: [] }, { argv: ['acp', '-v'] }])
    assert.notEqual(acpSpareKey({ ...shape, ...change }), key)
})

test('a dead, failed, mismatched or old warm agy is not used', () => {
  const ok = { key, alive: true, failed: false, at: 1000 }
  assert.equal(acpSpareUsable(ok, key, 2000), true)
  assert.equal(acpSpareUsable({ ...ok, alive: false }, key, 2000), false)
  assert.equal(acpSpareUsable({ ...ok, failed: true }, key, 2000), false)
  assert.equal(acpSpareUsable(ok, 'other', 2000), false)
  assert.equal(acpSpareUsable(ok, key, 1000 + ACP_SPARE_MAX_MS), false)
})
