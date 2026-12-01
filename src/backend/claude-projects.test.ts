import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error TS5097: node --test needs the .ts extension
import { buildProjects } from './project-build.ts'

test('pinned first, archived left out, sessions attached', () => {
  const s = { id: 's', provider: 'claude-code', updatedAt: '2026-11-23', cwd: '/x' } as never
  const r = buildProjects([{ id: 'a', name: 'A', last_message_at: '2026-11-22' }, { id: 'b', name: 'B', last_message_at: '2026-11-01' }, { id: 'c', archived_at: 'x' }], ['b'], new Map([['a', [s]]]))
  assert.deepEqual(r.map((p) => p.id), ['b', 'a'])
  assert.deepEqual(r[1].folders, ['/x'])
})
