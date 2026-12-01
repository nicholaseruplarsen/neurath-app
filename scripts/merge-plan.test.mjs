import { test } from 'node:test'
import assert from 'node:assert/strict'
import { exportedNames, importsOf, planMerge } from './merge-plan.mjs'

const repo = (head, origin) => ({
  textAt: (r) => origin[r] ?? null,
  headAt: (r) => head[r] ?? null,
  exists: (r) => r in origin
})

test('a merge with no backend files goes in at once', () => {
  assert.equal(planMerge({ incoming: ['src/renderer/src/a.tsx'], restarting: [], open: false, ...repo({}, {}) }).mode, 'all-now')
})

test('backend + renderer merge: renderer now, restart waits for the gate', () => {
  const head = { 'src/backend/x.ts': 'export const a = 1', 'src/renderer/src/v.tsx': "import { a } from '../../backend/x'" }
  const origin = { 'src/backend/x.ts': 'export const a = 2', 'src/renderer/src/v.tsx': "import { a } from '../../backend/x'\nconst z = a", 'scripts/s.mjs': '' }
  const p = planMerge({ incoming: ['src/backend/x.ts', 'src/renderer/src/v.tsx', 'scripts/s.mjs'], restarting: ['src/backend/x.ts'], open: false, ...repo(head, origin) })
  assert.equal(p.mode, 'split')
  assert.deepEqual(p.deliver, ['src/renderer/src/v.tsx'])
})

test('a renderer file using a new export of a held shared file waits too', () => {
  const head = { 'src/shared/s.ts': 'export const a = 1' }
  const origin = { 'src/shared/s.ts': 'export const a = 1\nexport function b() {}', 'src/renderer/src/v.tsx': "import { a, b } from '../../shared/s'" }
  const p = planMerge({ incoming: ['src/shared/s.ts', 'src/renderer/src/v.tsx'], restarting: ['src/shared/s.ts'], open: false, ...repo(head, origin) })
  assert.deepEqual(p.deliver, [])
  assert.match(p.wait[0], /needs src\/shared\/s\.ts \(b\)/)
})

test('new backend methods restart now; open gate goes all at once', () => {
  const base = { incoming: ['src/shared/backend.ts'], restarting: ['src/shared/backend.ts'], ...repo({}, {}) }
  assert.equal(planMerge({ ...base, adds: ['x.y'], open: false }).mode, 'restart-now')
  assert.equal(planMerge({ ...base, open: true }).mode, 'all-now')
})

test('files a task mirrors are not overwritten', () => {
  const p = planMerge({ incoming: ['src/backend/x.ts', 'src/renderer/a.tsx'], restarting: ['src/backend/x.ts'], open: false, blocked: () => true, ...repo({}, { 'src/renderer/a.tsx': '' }) })
  assert.deepEqual(p.deliver, [])
})

test('parsers', () => {
  assert.deepEqual([...exportedNames('export const a=1\nexport type T = 1\nexport { b as c, d }')], ['a', 'T', 'c', 'd'])
  assert.deepEqual(importsOf("import x, { y as z, type W } from './m'\nimport * as all from '../n'"), [{ spec: './m', names: ['y', 'W'] }, { spec: '../n', names: null }])
})
