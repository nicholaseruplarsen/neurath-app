#!/usr/bin/env node
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { randomUUID } from 'node:crypto'

const USAGE = 'usage: neurath-notify --from <script> --title <text> [--body <text> | --body-file <file|->] [--to jarvis|inbox] [--id <alert-id>] [--resend-after <seconds|30m|12h|7d>]'
const fail = (msg, code = 2) => {
  process.stderr.write(`neurath-notify: ${msg}\n${code === 2 ? `${USAGE}\n` : ''}`)
  process.exit(code)
}

const opts = {}
const argv = process.argv.slice(2)
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === '-h' || a === '--help') {
    process.stdout.write(`${USAGE}\n`)
    process.exit(0)
  }
  const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a)
  if (!m) fail(`unexpected ${a}`)
  opts[m[1]] = m[2] ?? argv[++i]
  if (opts[m[1]] === undefined) fail(`${a} needs a value`)
}
for (const k of Object.keys(opts)) if (!['from', 'to', 'id', 'title', 'body', 'body-file', 'resend-after'].includes(k)) fail(`unknown option --${k}`)

const from = opts.from ?? process.env.NEURATH_NOTIFY_FROM
if (!from) fail('--from <script name> is required')
if (!opts.title) fail('--title is required')
const to = opts.to ?? 'jarvis'
if (to !== 'jarvis' && to !== 'inbox') fail('--to is jarvis or inbox')
let body = opts.body
if (opts['body-file']) body = readFileSync(opts['body-file'] === '-' ? 0 : opts['body-file'], 'utf8')
let resendAfter
if (opts['resend-after']) {
  const r = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(opts['resend-after'])
  if (!r) fail('--resend-after is seconds, or a number with s, m, h or d')
  resendAfter = Number(r[1]) * { '': 1, s: 1, m: 60, h: 3600, d: 86400 }[r[2]]
}
const notice = { from, to, title: opts.title, ...(body ? { body } : {}), ...(opts.id ? { id: opts.id } : {}), ...(resendAfter ? { resendAfter } : {}) }

const dir = join(homedir(), '.neurath')
const spool = process.env.HARNESS_NOTIFY_SPOOL || join(dir, 'notify-spool')

function call(info) {
  const body = JSON.stringify({ method: 'notify.send', args: [notice] })
  const origin = `127.0.0.1:${info.port}`
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port: info.port, path: '/call', method: 'POST', timeout: 15_000, headers: { host: origin, origin: `http://${origin}`, authorization: `Bearer ${info.token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          if (res.statusCode !== 200) return reject(Object.assign(new Error(`backend answered ${res.statusCode}: ${text.slice(0, 200)}`), { retry: res.statusCode === 401 }))
          const reply = JSON.parse(text)
          reply.ok ? resolve(reply.value) : reject(Object.assign(new Error(reply.error ?? 'notify.send failed'), { retry: /Jarvis lives on the Mac|unknown backend method notify\.send/.test(reply.error ?? '') }))
        })
      }
    )
    req.on('timeout', () => req.destroy(Object.assign(new Error('backend didn’t answer in 15 s'), { retry: true })))
    req.on('error', (e) => reject(Object.assign(e, { retry: true })))
    req.end(body)
  })
}

function queue(why) {
  mkdirSync(spool, { recursive: true, mode: 0o700 })
  const file = join(spool, `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}.json`)
  writeFileSync(`${file}.tmp`, JSON.stringify(notice), { mode: 0o600 })
  renameSync(`${file}.tmp`, file)
  process.stdout.write(`${JSON.stringify({ queued: true, why, spool: basename(file) })}\n`)
  process.exit(0)
}

let info
try {
  const path = join(dir, 'bridge.json')
  if ((statSync(path).mode & 0o077) !== 0) fail(`${path} is readable by others; refusing to use its key`, 1)
  info = JSON.parse(readFileSync(path, 'utf8'))
} catch (e) {
  queue(`no backend (${e.code === 'ENOENT' ? 'no ~/.neurath/bridge.json' : e.message})`)
}
try {
  process.stdout.write(`${JSON.stringify(await call(info))}\n`)
} catch (e) {
  if (e.retry) queue(e.message)
  fail(e.message, 1)
}
