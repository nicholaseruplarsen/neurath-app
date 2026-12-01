import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error TS5097: node --test needs the .ts extension
import { ColdTails, markCold } from './cold-items.ts'

const msg = (text: string) => ({ kind: 'message' as const, role: 'user' as const, time: null, text })
const text = (i: { kind: string; text?: string } | null) => (i && i.kind === 'message' ? i.text : null)

test('a cold item resolves to the tail it was cut from, not the full transcript at that index', () => {
  const full = ['a', 'b', 'c', 'd', 'e'].map(msg)
  const cold = new ColdTails()
  cold.keep('chat', full.slice(3))
  assert.equal(text(cold.item('chat', 0)), 'd')
  assert.notEqual(text(full[0]), text(cold.item('chat', 0)))
  assert.equal(cold.item('chat', 9), null)
  assert.equal(cold.item('other', 0), null)
})

test('markCold flags shown items but not gap rows', () => {
  const t = { summary: {} as never, resumeCommand: '', omitted: 1, items: [{ ...msg('x'), index: 0 }, { kind: 'event' as const, time: null, text: 'gap', index: -1 }] }
  const out = markCold(t)
  assert.equal(out.items[0].cold, true)
  assert.equal(out.items[1].cold, undefined)
})

test('ColdTails keeps only the newest chats', () => {
  const cold = new ColdTails(2)
  cold.keep('a', [msg('1')])
  cold.keep('b', [msg('2')])
  cold.keep('a', [msg('3')])
  cold.keep('c', [msg('4')])
  assert.equal(cold.item('b', 0), null)
  assert.equal(text(cold.item('a', 0)), '3')
  assert.equal(text(cold.item('c', 0)), '4')
})
