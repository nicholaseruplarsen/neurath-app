import assert from 'node:assert/strict'
import { commitsNow, dirtyOf, typed } from '../src/renderer/src/data/file-edit-core.ts'
assert.equal(dirtyOf(null), false)
assert.equal(dirtyOf({ text: 'a', was: 'a' }), false)
assert.equal(dirtyOf({ text: 'ab', was: 'a' }), true)
assert.deepEqual(typed(null, 'ab', 'a'), { text: 'ab', was: 'a' }, 'the first key remembers the disk text')
assert.deepEqual(typed({ text: 'ab', was: 'a' }, 'abc', 'zzz'), { text: 'abc', was: 'a' }, 'later keys keep what editing started from')
assert.equal(commitsNow(null, typed(null, 'ab', 'a')), true, 'turning dirty draws at once')
assert.equal(commitsNow({ text: 'ab', was: 'a' }, { text: 'abc', was: 'a' }), false, 'typing while dirty draws nothing')
assert.equal(commitsNow({ text: 'ab', was: 'a' }, { text: 'a', was: 'a' }), true, 'typing back to the disk text draws at once')
console.log('ok')
