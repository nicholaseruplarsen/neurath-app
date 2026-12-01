import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error TS5097: node --test needs the .ts extension
import { launchReserve } from './launch-reserve.ts'

const bar = { left: 625, right: 1363, top: 846, bottom: 882 }

test('no pill, no reserve', () => assert.equal(launchReserve(null, bar), 0))
test('pill beside the composer, not over it: no reserve', () => assert.equal(launchReserve({ left: 1500, right: 1660, top: 849, bottom: 882 }, bar), 0))
test('pill above the bar row: no reserve', () => assert.equal(launchReserve({ left: 1223, right: 1382, top: 700, bottom: 733 }, bar), 0))
test('pill over the bar: reserve up to its left edge plus a gap', () => assert.equal(launchReserve({ left: 1223, right: 1382, top: 849, bottom: 882 }, bar), 148))
