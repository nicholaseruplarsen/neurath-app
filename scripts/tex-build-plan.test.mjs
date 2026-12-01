import assert from 'node:assert/strict'
import { texBuildStep } from '../src/renderer/src/data/tex-build-plan.ts'
assert.equal(texBuildStep('a', undefined, 'a'), 'cached')
assert.equal(texBuildStep('a', 'b', 'b'), 'join')
assert.equal(texBuildStep(undefined, 'b', 'b'), 'join')
assert.equal(texBuildStep('a', 'b', 'c'), 'build')
assert.equal(texBuildStep(undefined, undefined, 'x'), 'build')
console.log('ok')
