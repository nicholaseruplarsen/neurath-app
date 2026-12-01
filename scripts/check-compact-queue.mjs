import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readBridge } from './bridge-proxy.mjs'

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1] : fallback
}
const MODEL = arg('model', 'claude-sonnet-5-5')
const COUNT = Number(arg('messages', 4))
const TIMEOUT_MS = 6 * 60_000

const bridge = readBridge()
if (!bridge) {
  console.error('No running Neurath backend with the browser bridge (~/.neurath/bridge.json)')
  process.exit(2)
}
const origin = `http://127.0.0.1:${bridge.port}`

async function call(method, ...args) {
  const r = await fetch(`${origin}/__bridge/call`, {
    method: 'POST',
    headers: { authorization: `Bearer ${bridge.token}`, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ method, args })
  })
  const o = await r.json()
  if (!o.ok) throw new Error(`${method}: ${o.error}`)
  return o.value
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const started = Date.now()
const say = (s) => console.log(`${((Date.now() - started) / 1000).toFixed(0).padStart(4)} s  ${s}`)

async function settle(chat, what) {
  for (;;) {
    const v = await call('agent.view', 200, chat)
    const s = v.status
    if (s.failed.length) throw new Error(`${what}: a message failed: ${s.failed.map((f) => f.error).join('; ')}`)
    if (!s.running && !s.working && !s.queued.length) return v
    if (Date.now() - started > TIMEOUT_MS) throw new Error(`${what}: still ${s.running ? 'running' : 'not running'} with ${s.queued.length} queued${s.working ? ', one at Sending…' : ''} after ${TIMEOUT_MS / 60_000} min`)
    await sleep(2000)
  }
}

const cwd = mkdtempSync(join(tmpdir(), 'neurath-compact-check-'))
const chat = await call('agent.createChat', cwd)
say(`chat ${chat} in ${cwd} on ${MODEL}`)
let ok = false
try {
  await call('agent.claudeModel', chat, MODEL)
  await call('agent.renameChat', chat, 'Compact queue check (throwaway)').catch(() => undefined)
  await call('agent.send', 'Reply with exactly: ready', [], `check-${Date.now()}-0`, chat)
  await settle(chat, 'first turn')
  say('first turn done; sending /compact and queueing behind it')
  await call('agent.send', '/compact', [], `check-${Date.now()}-c`, chat)
  const tags = Array.from({ length: COUNT }, (_, i) => `check-${i + 1}-${Math.random().toString(36).slice(2, 7)}`)
  for (const t of tags) await call('agent.send', `Reply with exactly: ${t}`, [], `nonce-${t}`, chat)
  const v = await settle(chat, 'after /compact')
  const replies = v.items.filter((x) => x.kind === 'message' && x.role === 'assistant').map((x) => x.text).join('\n')
  const asked = v.items.filter((x) => x.kind === 'message' && x.role === 'user').map((x) => x.text).join('\n')
  const missing = tags.filter((t) => !asked.includes(t))
  const unanswered = tags.filter((t) => asked.includes(t) && !replies.includes(t))
  const compacted = v.items.some((x) => x.kind === 'event' && /compact/i.test(x.text))
  if (missing.length) throw new Error(`not delivered: ${missing.join(', ')}`)
  if (unanswered.length) console.log(`note: delivered but the reply didn't echo ${unanswered.join(', ')} (several queued messages can be answered together)`)
  say(`all ${COUNT} queued messages delivered after /compact${compacted ? '' : ' (no compaction marker seen in the transcript)'}`)
  ok = true
} catch (e) {
  say(`FAILED: ${e.message}`)
} finally {
  const s = (await call('agent.view', 1, chat).catch(() => null))?.status
  for (const m of [...(s?.failed ?? []), ...(s?.queued ?? [])]) await call('agent.discard', m.id).catch(() => call('agent.remove', m.id).catch(() => undefined))
  await call('agent.archiveChat', chat, true).catch((e) => say(`couldn't archive ${chat}: ${e.message}`))
}
process.exit(ok ? 0 : 1)
