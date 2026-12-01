#!/usr/bin/env node
import { spawn } from 'node:child_process'
import esbuild from 'esbuild'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dir = mkdtempSync(join(tmpdir(), 'homed-send-check-'))
const homeFile = join(dir, 'home.json')
const heldFile = join(dir, 'held-sends.json')

const stub = `
const { readFileSync, writeFileSync } = require('node:fs')
const file = process.env.FAKE_HOME
const read = () => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return { got: [], failed: [], nonces: [] } } }
class AwayRefusal extends Error {}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function awayCall(method, args) {
  const mode = process.env.FAKE_MODE || 'ok'
  await sleep(Number(process.env.FAKE_DELAY_MS || 0))
  const h = read()
  if (method === 'agent.recordFailed') { h.failed.push({ chat: args[0], text: args[1], why: args[3] }); writeFileSync(file, JSON.stringify(h)); return {} }
  if (method !== 'agent.send') throw new Error('unexpected ' + method)
  if (mode === 'refuse') throw new AwayRefusal('That chat is busy elsewhere')
  if (mode === 'down') throw new Error('connect ECONNREFUSED')
  if (!h.nonces.includes(args[2])) { h.nonces.push(args[2]); h.got.push(args[0]); writeFileSync(file, JSON.stringify(h)) }
  return { sessionId: args[3], queued: [] }
}
module.exports = { AwayRefusal, awayCall, awayHost: () => 'fakehome' }
`
writeFileSync(join(dir, 'away-stub.cjs'), stub)
writeFileSync(join(dir, 'ssh-stub.cjs'), `module.exports = { hostAlive: async () => ({ ok: process.env.FAKE_MODE !== 'down' }) }`)
const bundle = join(dir, 'homed-send.cjs')
await esbuild.build({
  entryPoints: [join(root, 'src/backend/homed-send.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundle,
  logLevel: 'error',
  plugins: [
    {
      name: 'stubs',
      setup(b) {
        b.onResolve({ filter: /^\.\/away$/ }, () => ({ path: join(dir, 'away-stub.cjs') }))
        b.onResolve({ filter: /^\.\/ssh-master$/ }, () => ({ path: join(dir, 'ssh-stub.cjs') }))
        b.onResolve({ filter: /^\.\/agent$|^\.\.\/shared\// }, (a) => ({ path: a.path, external: true }))
      }
    }
  ]
})

const agentStub = `{ status: (id) => ({ sessionId: id, queued: [], failed: [] }), attachments: { bytes: () => null }, canStandIn: () => false, standIn() {}, registry: { read: () => [] }, returnHome: async () => {} }`
const driver = (body) => `const m = require(${JSON.stringify(bundle)}); const agent = ${agentStub};
(async () => { ${body} })().catch((e) => { console.error('driver: ' + e.message); process.exit(3) })`

function run(body, env, { killAfterMs } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', driver(body)], { env: { ...process.env, FAKE_HOME: homeFile, HARNESS_HELD_SENDS_FILE: heldFile, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (d) => {
      out += d
      if (killAfterMs !== undefined && out.includes('ACKED')) setTimeout(() => child.kill('SIGKILL'), killAfterMs)
    })
    child.stderr.on('data', (d) => (out += d))
    child.on('exit', (code, signal) => resolve({ code, signal, out }))
  })
}
const home = () => JSON.parse(readFileSync(homeFile, 'utf8'))
const held = () => {
  try {
    return JSON.parse(readFileSync(heldFile, 'utf8'))
  } catch {
    return []
  }
}
const reset = () => {
  writeFileSync(homeFile, JSON.stringify({ got: [], failed: [], nonces: [] }))
  writeFileSync(heldFile, '[]')
}
const send = (text) => `const v = await m.sendHomed(agent, 'fakehome', [${JSON.stringify(text)}, [], 'nonce-' + ${JSON.stringify(text)}, 'chat-1'], () => { throw new Error('no local') }, (e) => e); console.log('ACKED ' + JSON.stringify(v.queued.map((q) => q.id)))`
const tend = `await m.tendHomed(agent); console.log('TENDED')`

const fails = []
const expect = (name, ok, detail) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`)
  if (!ok) fails.push(name)
}

reset()
const a = await run(send('lost-on-restart'), { FAKE_DELAY_MS: '3000' }, { killAfterMs: 50 })
expect('the slow send is acknowledged as sending', /ACKED \["sending-/.test(a.out), a.out)
expect('the killed backend leaves it in the outbox', held().length === 1 && held()[0].state === 'sending', JSON.stringify(held()))
expect('the home has not got it yet', home().got.length === 0, JSON.stringify(home()))
await run(tend, {})
expect('the next backend delivers it', JSON.stringify(home().got) === '["lost-on-restart"]', JSON.stringify(home()))
expect('and clears the outbox', held().length === 0, JSON.stringify(held()))

reset()
await run(send('landed-then-killed'), { FAKE_DELAY_MS: '600' }, { killAfterMs: 900 })
expect('the home got it once', home().got.length === 1, JSON.stringify(home()))
await run(tend, {})
expect('tending again does not deliver it twice', home().got.length === 1 && held().length === 0, JSON.stringify({ home: home(), held: held() }))

reset()
await run(send('old-orphan'), { FAKE_DELAY_MS: '3000' }, { killAfterMs: 50 })
await run(tend, { HARNESS_ORPHAN_MAX_MS: '1' })
expect('an old orphan is marked failed on its home', home().failed.length === 1 && home().failed[0].text === 'old-orphan' && home().got.length === 0, JSON.stringify(home()))
expect('and leaves the outbox', held().length === 0, JSON.stringify(held()))

reset()
await run(send('refused-later'), { FAKE_DELAY_MS: '3000' }, { killAfterMs: 50 })
await run(tend, { FAKE_MODE: 'refuse' })
expect('a refused resend is marked failed on its home', home().failed.length === 1 && held().length === 0, JSON.stringify({ home: home(), held: held() }))

reset()
await run(send('home-down'), { FAKE_DELAY_MS: '3000' }, { killAfterMs: 50 })
await run(tend, { FAKE_MODE: 'down' })
expect('it waits while the home is down', held().length === 1 && home().got.length === 0, JSON.stringify({ home: home(), held: held() }))
await run(tend, {})
expect('and is delivered when it is back', home().got.length === 1 && held().length === 0, JSON.stringify({ home: home(), held: held() }))

reset()
await run(send('fast') + `; await new Promise((r) => setTimeout(r, 200))`, {})
expect('a fast send is delivered and leaves no outbox entry', home().got.length === 1 && held().length === 0, JSON.stringify({ home: home(), held: held() }))

console.log(fails.length ? `homed-send-check: ${fails.length} failed` : 'homed-send-check: every send was delivered or marked failed')
process.exit(fails.length ? 1 : 0)
