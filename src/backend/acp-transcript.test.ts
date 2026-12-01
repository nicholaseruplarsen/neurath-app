import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error TS5097: node --test needs the .ts extension
import { AUTO_COMPACT_TOKENS, acpCompactRecords, autoCompactDue } from './acp-transcript.ts'

test('Gemini compacts on its own only once its context reaches the limit', () => {
  assert.equal(AUTO_COMPACT_TOKENS, 200_000)
  assert.equal(autoCompactDue(199_999), false)
  assert.equal(autoCompactDue(200_000), true)
  assert.equal(autoCompactDue(null), false)
  assert.equal(autoCompactDue(undefined), false)
})

test('an automatic compaction writes only the divider, marked auto, with its size', () => {
  const o = { sessionId: 's', cwd: '/w', parent: 'p', at: '2026-12-01T00:00:00.000Z', userUuid: 'u', uuid: 'b', preTokens: 250_000 }
  const auto = acpCompactRecords({ ...o, auto: true })
  assert.equal(auto.length, 1)
  assert.deepEqual([auto[0].subtype, auto[0].parentUuid, auto[0].compactMetadata], ['compact_boundary', 'p', { trigger: 'auto', preTokens: 250_000 }])
  const manual = acpCompactRecords(o)
  assert.deepEqual(manual.map((r) => r.type), ['user', 'system'])
  assert.equal((manual[1].compactMetadata as { trigger: string }).trigger, 'manual')
})
