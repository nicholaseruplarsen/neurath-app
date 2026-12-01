import { test } from 'node:test'
import assert from 'node:assert/strict'
import { latestOnly, statusFits } from '../src/renderer/src/data/view-fit.ts'

test('a status only lands on the history of its own chat', () => {
  assert.equal(statusFits('analyst', 'analyst'), true)
  assert.equal(statusFits('analyst', 'jarvis'), false)
  assert.equal(statusFits(null, 'jarvis'), true)
  assert.equal(statusFits('analyst', null), true)
})

test('only the latest chat switch is answered, however late the earlier replies come', () => {
  const asks = latestOnly()
  const toJarvis = asks.ask()
  const toIlya = asks.ask()
  assert.equal(toJarvis(), false)
  assert.equal(toIlya(), true)
  const toJim = asks.ask()
  assert.equal(toIlya(), false)
  assert.equal(toJim(), true)
})
