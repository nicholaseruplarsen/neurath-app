import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bashCall, bashPrefix, bashResult, exactKey, newBashTally, newReadChain, readKind, readStep, topBash } from '../src/shared/bash-stats.ts'

test('prefix strips a leading cd and keeps 2 words, 3 for npm run / git -C', () => {
  assert.equal(bashPrefix('cd ~/x && sed -n 1,20p a.ts'), 'sed -n')
  assert.equal(bashPrefix('cd /tmp; grep -n foo bar'), 'grep -n')
  assert.equal(bashPrefix('npm run lint -- --fix'), 'npm run lint')
  assert.equal(bashPrefix('git -C repo log --oneline'), 'git -C repo')
  assert.equal(bashPrefix('  ls  '), 'ls')
  assert.equal(bashPrefix('ssh devbox "uptime"'), 'ssh devbox')
  assert.equal(exactKey('  git status \n'), 'git status')
})

test('tally counts calls, failures by id, share, and the day cut', () => {
  const t = newBashTally()
  const d1 = Date.parse('2026-11-01T10:00:00Z')
  const d2 = Date.parse('2026-11-20T10:00:00Z')
  bashCall(t, 'a', 'ssh devbox ls', d1)
  bashCall(t, 'b', 'ssh devbox ls', d2)
  bashCall(t, 'c', 'git status', d2)
  bashResult(t, 'b', true)
  bashResult(t, 'c', false)
  bashResult(t, 'zz', true)
  const all = topBash([t])
  assert.equal(all.calls, 3)
  assert.equal(all.failures, 1)
  assert.deepEqual(all.prefixes[0], { cmd: 'ssh devbox', calls: 2, failures: 1, share: 2 / 3 })
  assert.deepEqual(all.exact, [{ cmd: 'ssh devbox ls', calls: 2, failures: 1, share: 2 / 3 }])
  const week = topBash([t], '2026-11-15')
  assert.equal(week.calls, 2)
  assert.equal(week.exact.length, 0)
})

test('read chain and sed after grep', () => {
  assert.equal(readKind('Bash', { command: 'cd x && sed -n 1,2p f' }), 'sed')
  assert.equal(readKind('Bash', { command: 'sed -i s/a/b/ f' }), null)
  assert.equal(readKind('Bash', { command: 'rg foo' }), 'grep')
  assert.equal(readKind('Edit', {}), null)
  const seq = [
    ['Grep', {}],
    ['Bash', { command: 'sed -n 1,9p a' }],
    ['Read', {}],
    ['Edit', {}],
    ['Bash', { command: 'sed -n 1p a' }],
    ['Bash', { command: 'grep -n x a' }],
    ['Bash', { command: 'sed -n 2p a' }]
  ]
  const c = seq.reduce((s, [n, i]) => readStep(s, n, i), newReadChain())
  assert.deepEqual({ ...c, prev: undefined }, { prev: undefined, readOnly: 6, chained: 4, sed: 3, sedAfterGrep: 2 })
})
