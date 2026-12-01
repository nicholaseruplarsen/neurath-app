import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fillJoin, liveCount, pillText } from './live-core.mjs'

test('counts only files changed in the last ten minutes, by tool', () => {
  const now = Date.parse('2026-01-01T12:00:00Z')
  const files = [
    { tool: 'Claude Code', mtimeMs: now - 60_000 },
    { tool: 'Claude Code', mtimeMs: now - 11 * 60_000 },
    { tool: 'Codex', mtimeMs: now - 9 * 60_000 },
    { tool: 'Codex', mtimeMs: now + 10 * 60_000 }
  ]
  const r = liveCount(files, now)
  assert.equal(r.live, 2)
  assert.deepEqual(r.byTool, { 'Claude Code': 1, Codex: 1 })
  assert.equal(r.windowMinutes, 10)
})

test('pill text and join fill', () => {
  assert.equal(pillText(1), '1 AI agent live')
  assert.equal(pillText(3), '3 AI agents live')
  assert.equal(fillJoin('git clone {{REPO}}', 'https://example.com/r.git'), 'git clone https://example.com/r.git')
  assert.match(fillJoin('git clone {{REPO}}', ''), /not published yet/)
})
