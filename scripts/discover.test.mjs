import test from 'node:test'
import assert from 'node:assert/strict'
import { agentStores, descend, FETCHABLE_TOOLS, isChat, summarize, tilde, toolsToInstallOnStart, toolState } from '../src/shared/discover.ts'

test('first start installs each tool with a build here, once, unless it is already on the machine', () => {
  const none = () => false
  assert.deepEqual(toolsToInstallOnStart(FETCHABLE_TOOLS, [], 'darwin-arm64', none), ['fsearch', 'sgrep'])
  assert.deepEqual(toolsToInstallOnStart(FETCHABLE_TOOLS, [], 'linux-x64', none), [])
  assert.deepEqual(toolsToInstallOnStart(FETCHABLE_TOOLS, ['fsearch'], 'darwin-arm64', none), ['sgrep'])
  assert.deepEqual(toolsToInstallOnStart(FETCHABLE_TOOLS, [], 'darwin-arm64', (n) => n === 'sgrep'), ['fsearch'])
})

const H = '/h/u'
const byLabel = (stores) => Object.fromEntries(stores.map((s) => [s.label, s]))

test('stores follow each agent’s own folder overrides', () => {
  const plain = byLabel(agentStores({}, H, 'linux'))
  assert.equal(plain['Claude Code'].root, '/h/u/.claude/projects')
  assert.equal(plain.Codex.root, '/h/u/.codex/sessions')
  assert.equal(plain.opencode.root, '/h/u/.local/share/opencode/opencode.db')
  assert.equal(plain.Cursor.root, '/h/u/.config/Cursor/User/globalStorage/state.vscdb')
  const moved = byLabel(agentStores({ CLAUDE_CONFIG_DIR: '/c/', CODEX_HOME: '/x', XDG_DATA_HOME: '/d' }, H, 'linux'))
  assert.equal(moved['Claude Code'].root, '/c/projects')
  assert.equal(moved.Codex.root, '/x/sessions')
  assert.equal(moved.opencode.root, '/d/opencode/opencode.db')
})

test('the Claude app stores and the macOS Cursor path are only on macOS', () => {
  const mac = byLabel(agentStores({}, H, 'darwin'))
  assert.ok(mac['Claude app (Code)'])
  assert.equal(mac.Cursor.root, '/h/u/Library/Application Support/Cursor/User/globalStorage/state.vscdb')
  assert.ok(!byLabel(agentStores({}, H, 'linux'))['Claude app (Code)'])
})

test('isChat matches only files of the layout at its depth', () => {
  const claude = { kind: 'files', ext: '.jsonl', depth: [1, 1] }
  assert.ok(isChat(claude, 'a.jsonl', false, 1, '-proj'))
  assert.ok(!isChat(claude, 'a.jsonl', false, 0, ''))
  assert.ok(!isChat(claude, 'a.jsonl', false, 2, 'subagents'))
  assert.ok(!isChat(claude, 'a.json', false, 1, '-proj'))
  assert.ok(!isChat(claude, '.a.jsonl', false, 1, '-proj'))
  const gemini = { kind: 'files', ext: '.json', depth: [2, 2], parent: 'chats' }
  assert.ok(isChat(gemini, 's.json', false, 2, 'chats'))
  assert.ok(!isChat(gemini, 'logs.json', false, 2, 'logs'))
  const cowork = { kind: 'files', ext: '', depth: [2, 2], prefix: 'local_', dirs: true }
  assert.ok(isChat(cowork, 'local_1', true, 2, 'x'))
  assert.ok(!isChat(cowork, 'local_1', false, 2, 'x'))
})

test('the walk stops at the deepest chat level and skips hidden folders', () => {
  const codex = { kind: 'files', ext: '.jsonl', depth: [3, 3] }
  assert.ok(descend(codex, '2026', 0))
  assert.ok(descend(codex, '18', 2))
  assert.ok(!descend(codex, 'deeper', 3))
  assert.ok(!descend(codex, '.git', 0))
})

test('summarize groups by agent, newest first, and lists what is missing', () => {
  const v = summarize(
    [
      { agent: 'codex', label: 'Codex', root: '~/.codex/sessions', exists: true, count: 3, newest: 100 },
      { agent: 'codex', label: 'Codex (archived)', root: '~/.codex/archived_sessions', exists: true, count: 2, newest: 300 },
      { agent: 'claude-code', label: 'Claude Code', root: '~/.claude/projects', exists: true, count: 10, newest: 200 },
      { agent: 'cursor', label: 'Cursor', root: 'db', exists: true, count: null, newest: 50, error: 'locked' },
      { agent: 'pi', label: 'pi', root: '~/.pi/agent/sessions', exists: false, count: null, newest: null }
    ],
    1000,
    12
  )
  assert.deepEqual(v.agents.map((a) => [a.label, a.count, a.newest]), [['Codex', 5, 300], ['Claude Code', 10, 200], ['Cursor', 0, 50]])
  assert.equal(v.total, 15)
  assert.deepEqual(v.missing.map((m) => m.label), ['pi'])
})

test('tilde and tool state', () => {
  assert.equal(tilde('/h/u/.claude', H), '~/.claude')
  assert.equal(tilde('/h/uu', H), '/h/uu')
  const fs = FETCHABLE_TOOLS.find((t) => t.name === 'fsearch')
  assert.equal(toolState(fs, null, 'darwin-arm64').unavailable, null)
  assert.match(toolState(fs, null, 'linux-x64').unavailable, /No fsearch build for linux-x64/)
  for (const t of FETCHABLE_TOOLS) for (const b of Object.values(t.builds)) assert.match(b.sha256, /^[0-9a-f]{64}$/)
})
