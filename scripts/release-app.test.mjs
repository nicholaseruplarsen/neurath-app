import { test } from 'node:test'
import assert from 'node:assert/strict'
import { infoPlist, launcher, variant } from './release-app.mjs'

test('the release variant has its own name, bundle id and isolated env', () => {
  const v = variant('release')
  const plist = infoPlist(v, '/tmp/co')
  assert.match(plist, /<string>Neurath Release<\/string>/)
  assert.match(plist, /<string>dev\.neurath\.release<\/string>/)
  const sh = launcher(v, '/tmp/co', '/usr/bin')
  for (const want of ['export HOME="$NEW_HOME"', 'NEURATH_USER_DATA=', "NEURATH_SCHEME='neurath-release'", 'HARNESS_MAC_ROUTE_PORT=47335', 'ln -s "$REAL_HOME/$f"', 'node_modules/.bin/electron']) assert.ok(sh.includes(want), want)
  assert.ok(!sh.includes('npm run window'), 'runs the built app, not the dev server')
})

test('the plain app shares the real home', () => {
  const sh = launcher(variant('app'), '/tmp/co', '/usr/bin')
  assert.ok(!sh.includes('NEURATH_USER_DATA'))
  assert.match(infoPlist(variant('app'), '/tmp/co'), /dev\.neurath\.app/)
})

test('paths are quoted for the shell and escaped in the plist', () => {
  assert.ok(launcher(variant('app'), "/tmp/it's", '/usr/bin').includes(`CHECKOUT='/tmp/it'\\''s'`))
  assert.match(infoPlist(variant('app'), '/tmp/a&b'), /\/tmp\/a&amp;b/)
})

test('an unknown variant is refused', () => assert.throws(() => variant('nope'), /unknown variant/))
