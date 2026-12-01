import { test } from 'node:test'
import assert from 'node:assert/strict'
import { quotePlace, quoteSkip, quoteStep } from '../src/renderer/src/data/quote-place.ts'

test('resize never measures: it hides a shown button and does nothing otherwise', () => {
  for (const ev of ['resize']) {
    assert.equal(quoteStep(ev, true, true), 'clear')
    assert.equal(quoteStep(ev, true, false), 'none')
    assert.equal(quoteStep(ev, false, false), 'none')
  }
})
test('rects are read only on selectionchange or scrollend while a selection exists', () => {
  assert.equal(quoteStep('selectionchange', true, false), 'place')
  assert.equal(quoteStep('scrollend', true, true), 'place')
  assert.equal(quoteStep('selectionchange', false, true), 'clear')
  assert.equal(quoteStep('selectionchange', false, false), 'none')
})
test('the button sits under the selection, clamped to the pane and window', () => {
  const box = { top: 100, bottom: 600, left: 0, right: 800 }
  assert.deepEqual(quotePlace({ top: 200, bottom: 220, left: 50, right: 300 }, box, 1000, 800), { top: 226, left: 260 })
  assert.deepEqual(quotePlace({ top: 580, bottom: 595, left: 0, right: 5 }, box, 1000, 800), { top: 564, left: 6 })
  assert.equal(quotePlace({ top: 700, bottom: 720, left: 0, right: 10 }, box, 1000, 800), null)
})
test('typing in a field never reads the selection, unless a button must be cleared', () => {
  for (const f of [{ tag: 'TEXTAREA', editable: false }, { tag: 'INPUT', editable: false }, { tag: 'DIV', editable: true }]) {
    assert.equal(quoteSkip(f, null, false), true)
    assert.equal(quoteSkip(f, null, true), false)
  }
  assert.equal(quoteSkip({ tag: 'BUTTON', editable: false }, null, false), false)
  assert.equal(quoteSkip(null, null, false), false)
})
test('a selection outside every watched root is skipped', () => {
  assert.equal(quoteSkip(null, false, false), true)
  assert.equal(quoteSkip(null, true, false), false)
  assert.equal(quoteSkip(null, false, true), false)
})
