#!/usr/bin/env node
import { createECDH, createHmac, createPrivateKey, createCipheriv, randomBytes, sign } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const b64u = (b) => Buffer.from(b).toString('base64url')
const unb64u = (s) => Buffer.from(String(s), 'base64url')
const hmac = (key, data) => createHmac('sha256', key).update(data).digest()
const SUBJECT = 'mailto:webpush@example.com'

export function storeFile() {
  if (process.env.NEURATH_WEBPUSH_FILE) return process.env.NEURATH_WEBPUSH_FILE
  const mac = join(homedir(), '.neurath', 'webpush.json')
  const wsl = join(homedir(), '.neurath-watch', 'webpush.json')
  return existsSync(mac) || !existsSync(wsl) ? mac : wsl
}

export function readStore(file = storeFile()) {
  try {
    const s = JSON.parse(readFileSync(file, 'utf8'))
    return { vapid: s.vapid ?? null, subscriptions: Array.isArray(s.subscriptions) ? s.subscriptions : [] }
  } catch {
    return { vapid: null, subscriptions: [] }
  }
}

export function writeStore(store, file = storeFile()) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(`${file}.tmp`, JSON.stringify(store, null, 2) + '\n', { mode: 0o600 })
  renameSync(`${file}.tmp`, file)
}

export function vapid(file = storeFile()) {
  const store = readStore(file)
  if (store.vapid) return store.vapid
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  store.vapid = { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) }
  writeStore(store, file)
  return store.vapid
}

export function subscribe(sub, label = '', file = storeFile()) {
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) throw new Error('Not a push subscription')
  const store = readStore(file)
  store.subscriptions = [...store.subscriptions.filter((s) => s.endpoint !== sub.endpoint), { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, label, at: new Date().toISOString() }]
  writeStore(store, file)
  return store.subscriptions.length
}

function jwt(audience, keys) {
  const pub = unb64u(keys.publicKey)
  const key = createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: keys.privateKey, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) }, format: 'jwk' })
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
  const body = b64u(JSON.stringify({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SUBJECT }))
  const sig = sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' })
  return `${head}.${body}.${b64u(sig)}`
}

export function encrypt(sub, payload) {
  const ua = unb64u(sub.keys.p256dh)
  const auth = unb64u(sub.keys.auth)
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const as = ecdh.getPublicKey()
  const secret = ecdh.computeSecret(ua)
  const salt = randomBytes(16)
  const ikm = hmac(hmac(auth, secret), Buffer.concat([Buffer.from('WebPush: info\0'), ua, as, Buffer.from([1])]))
  const prk = hmac(salt, ikm)
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16)
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12)
  const cipher = createCipheriv('aes-128-gcm', cek, nonce)
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()])
  const head = Buffer.alloc(21)
  salt.copy(head, 0)
  head.writeUInt32BE(4096, 16)
  head.writeUInt8(65, 20)
  return Buffer.concat([head, as, body])
}

async function sendOne(sub, payload, keys) {
  const aud = new URL(sub.endpoint).origin
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: { Authorization: `vapid t=${jwt(aud, keys)}, k=${keys.publicKey}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' },
    body: encrypt(sub, payload),
    signal: AbortSignal.timeout(15_000)
  })
  return { status: res.status, text: res.ok ? '' : (await res.text().catch(() => '')).slice(0, 200) }
}

const PREAMBLE = [/^From [^.:\n]{1,80}?(?:\([^)\n]{0,40}\))?,? not from Owner\.\s*/i, /^(?:[A-Z][\w'’-]*(?: [A-Z][\w'’-]*)? is his chief of staff\.)\s*/, /^From [A-Z][^.:\n]{0,60}?(?:\([^)\n]{0,40}\))?[:.]\s+/]

export function withoutPreamble(text) {
  let s = String(text).replace(/\s+/g, ' ').trim()
  const head = /^([^·]{1,60} · )/.exec(s)?.[1] ?? ''
  s = s.slice(head.length)
  for (let changed = true; changed; ) {
    changed = false
    for (const p of PREAMBLE) {
      const next = s.replace(p, '')
      if (next !== s && next.trim()) {
        s = next
        changed = true
      }
    }
  }
  return head + s.charAt(0).toUpperCase() + s.slice(1)
}

export const titleOf = (title) => String(title).replace(/^From\s+/i, '').replace(/\s*\([^)]*\)\s*$/, '').replace(/[:.]\s*$/, '').trim() || 'Neurath'

export async function pushAll(message, { title = 'Jarvis', url = '/#/jarvis', icon } = {}, file = storeFile()) {
  message = withoutPreamble(message)
  title = titleOf(title)
  const store = readStore(file)
  if (!store.vapid || !store.subscriptions.length) throw new Error('No phone has turned on notifications yet: open Neurath on the iPhone (from the Home Screen) and tap Notify this phone')
  const payload = JSON.stringify({ title: String(title).slice(0, 80), body: String(message).replace(/\s+/g, ' ').trim().slice(0, 400), url, ...(icon ? { icon } : {}) })
  const results = await Promise.all(store.subscriptions.map((s) => sendOne(s, payload, store.vapid).catch((e) => ({ status: 0, text: e.message }))))
  const gone = new Set(store.subscriptions.filter((_, i) => results[i].status === 404 || results[i].status === 410).map((s) => s.endpoint))
  if (gone.size && file === storeFile()) writeStore({ ...readStore(file), subscriptions: readStore(file).subscriptions.filter((s) => !gone.has(s.endpoint)) }, file)
  const sent = results.filter((r) => r.status >= 200 && r.status < 300).length
  if (!sent) throw new Error(`No push went out: ${results.map((r) => `${r.status} ${r.text}`.trim()).join('; ')}`)
  return { sent }
}

if (/(^|\/)webpush\.mjs$/.test(process.argv[1] ?? '')) {
  const [cmd, ...rest] = process.argv.slice(2)
  const opt = (name) => {
    const i = rest.indexOf(name)
    return i >= 0 ? rest.splice(i, 2)[1] : undefined
  }
  if (cmd !== 'send') {
    console.error('Usage: node webpush.mjs send "message" [--title T] [--url U] [--icon U]')
    process.exit(2)
  }
  const title = opt('--title')
  const url = opt('--url')
  const icon = opt('--icon')
  pushAll(rest.join(' '), { ...(title ? { title } : {}), ...(url ? { url } : {}), ...(icon ? { icon } : {}) })
    .then((r) => console.log(`pushed to ${r.sent}`))
    .catch((e) => {
      console.error(`webpush: ${e.message}`)
      process.exit(1)
    })
}
