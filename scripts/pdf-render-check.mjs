import { thumbOf } from '../src/renderer/src/data/overlay-bar.ts'
import assert from 'node:assert/strict'
import { NEAR, SEEN, needsRender, pageBox, placeAt, yieldEach } from '../src/renderer/src/data/pdf-render.ts'
const a = {}
const b = {}
const at = (src, zoom, dpr) => ({ src, zoom, dpr })
assert.equal(needsRender(null, false, at(a, 1, 2)), false)
assert.equal(needsRender(null, true, at(a, 1, 2)), true)
assert.equal(needsRender(at(a, 1, 2), true, at(a, 1, 2)), false, 'scrolling back to a drawn page draws nothing')
assert.equal(needsRender(at(a, 1, 2), true, at(a, 1.2, 2)), true, 'zoom redraws')
assert.equal(needsRender(at(a, 1, 2), true, at(a, 1, 1)), true, 'dpr redraws')
assert.equal(needsRender(at(a, 1, 2), true, at(b, 1, 2)), true, 'new document redraws')
const q = []
yieldEach((f) => q.push(f))(() => q.push('ran'))
assert.equal(q.length, 1)
assert.deepEqual(pageBox(600, 800), { width: 600, height: 800, containIntrinsicSize: '600px 800px' })
assert.ok(parseFloat(SEEN) < parseFloat(NEAR), 'text layers live in a tighter band than canvases')
assert.equal(placeAt([], [], 0, 0), null)
assert.deepEqual(placeAt([0, 100, 200], [100, 100, 100], 150, 4), { page: 2, frac: 0.5, left: 4 })
assert.equal(placeAt([0, 100, 200], [100, 100, 100], 250, 0).page, 3, 'past the last top is the last page')
assert.equal(placeAt([12, 112], [100, 100], 0, 0).page, 1, 'above the first page is page 1')
assert.equal(thumbOf(0, 500, 500), null, 'no thumb when nothing scrolls')
assert.deepEqual(thumbOf(0, 1000, 500), { size: 250, top: 0 })
assert.deepEqual(thumbOf(500, 1000, 500), { size: 250, top: 250 }, 'at the bottom the thumb ends at the bottom')
assert.equal(thumbOf(0, 100000, 500).size, 32, 'thumb keeps a grabbable size')
console.log('ok')
