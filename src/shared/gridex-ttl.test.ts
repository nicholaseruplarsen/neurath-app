import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error TS5097: node --test needs the .ts extension
import { GRIDEX_PATHS, GRIDEX_TTL } from './gridex.ts'

test('every Gridex path is cached, so no open waits on a live round trip; health for 30 s', () => {
  for (const p of GRIDEX_PATHS) assert.ok(GRIDEX_TTL[p] > 0, p)
  assert.equal(GRIDEX_TTL.health, 30_000)
})
