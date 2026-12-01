import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error TS5097: node --test needs the .ts extension
import { NO_UUIDS, acpPromptOf, adapterEnv, claudeAcpOptions, exitCodeOf, sentPrompt, translateFrame } from './claude-acp.ts'

const chat = '11111111-2222-3333-4444-555555555555'

test('a new chat starts with its own session id, model and no idle compaction', () => {
  const r = claudeAcpOptions(['-p', '--session-id', chat, '--model', 'haiku', '--permission-mode', 'bypassPermissions', '--disable-slash-commands'], chat)
  assert.ok(!('error' in r))
  assert.equal(r.resume, null)
  assert.equal(r.mode, 'bypassPermissions')
  assert.equal(r.model, 'haiku')
  assert.deepEqual(r.options.extraArgs, { 'disable-slash-commands': null, 'session-id': chat })
  assert.deepEqual(r.options.settings, { idleCompaction: false })
  assert.equal(adapterEnv({ A: '1' }, r).ANTHROPIC_MODEL, 'haiku')
})

test('a fork resumes at a point under the chat id; a resume keeps the session', () => {
  const fork = claudeAcpOptions(['--resume', 'old', '--fork-session', '--session-id', chat, '--resume-session-at', 'u1'], chat)
  assert.ok(!('error' in fork))
  assert.equal(fork.resume, 'old')
  assert.equal(fork.options.forkSession, true)
  assert.equal(fork.options.resumeSessionAt, 'u1')
  const resume = claudeAcpOptions(['--resume', chat], chat)
  assert.ok(!('error' in resume))
  assert.deepEqual(resume.options.extraArgs, {})
  assert.deepEqual(claudeAcpOptions(['--chrome', '--session-id', chat], chat), { error: 'the flag --chrome has no ACP equivalent' })
  assert.ok('error' in claudeAcpOptions(['--session-id', 'other'], chat))
})

test('prompts carry text, images and documents', () => {
  assert.deepEqual(acpPromptOf('hi'), [{ type: 'text', text: 'hi' }])
  assert.deepEqual(acpPromptOf(''), [])
  assert.deepEqual(acpPromptOf([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA' } }]), [{ type: 'image', mimeType: 'image/png', data: 'AA' }])
  assert.equal((acpPromptOf([{ type: 'document', title: 'a b.pdf', source: { type: 'base64', media_type: 'application/pdf', data: 'AA' } }])[0] as any).resource.uri, 'file:///a%20b.pdf')
})

test('the adapter’s uuids map back to the ones Neurath sent, in order', () => {
  let u = sentPrompt(sentPrompt(NO_UUIDS, 'mine1'), 'mine2')
  let t = translateFrame(u, { type: 'user', isReplay: true, uuid: 'theirs1' })
  assert.deepEqual(t.out, [{ type: 'system', subtype: 'neurath_uuid', uuid: 'mine1', transcript: 'theirs1' }])
  u = t.uuids
  t = translateFrame(u, { type: 'command_lifecycle', command_uuid: 'theirs2', state: 'started' })
  assert.equal((t.out[1] as any).command_uuid, 'mine2')
  u = t.uuids
  t = translateFrame(u, { type: 'result', user_message_uuids: ['theirs1', 'theirs2', 'x'] })
  assert.deepEqual((t.out[0] as any).user_message_uuids, ['mine1', 'mine2', 'x'])
  assert.deepEqual(translateFrame(u, { type: 'assistant' }).out, [{ type: 'assistant' }])
})

test('the exit code claude -p would have had', () => {
  assert.equal(exitCodeOf('Claude Code process exited with code 143'), 143)
  assert.equal(exitCodeOf('terminated by signal SIGKILL'), 137)
  assert.equal(exitCodeOf('ProcessTransport is not ready'), 1)
  assert.equal(exitCodeOf('Invalid params'), null)
})
