#!/usr/bin/env node
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir, hostname, tmpdir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const USAGE = `usage: npm run board -- <action> [ticket] [message] [options]
       (from anywhere: node ~/.neurath/tasks.noindex/dev/scripts/board.mjs …)

actions:
  read                         tickets on the board (ready ones can be claimed)
  thread T-3 [--wait [s]]      a ticket's posts; --wait blocks until a new one
  claim [T-3] [--ready] [--label x] [--lease 15m] [--wait [s]]
  renew T-3 [--lease 30m]      release T-3      complete T-3 ["what was done"] [--pr 12]
  post [T-3] "message"         post [T-3] --schema ci --data '{"state":"pass"}'
  schedule [T-3] "message" --in 5m   (or --at <ISO time>)      unschedule F-1a2b3c
  add "title" [--note …] [--labels a,b] [--blocked-by T-1,T-2]
  set T-3 [--labels a,b] [--add-labels x] [--remove-labels y] [--blocked-by T-1] [--title …]
  watch T-3 / unwatch T-3      (Neurath chats only: replies wake them)

options:
  --board <name|chat id>  which board (default $NEURATH_BOARD or Harness)
  --as <id> --name <shown name> --harness gemini|codex|claude|cli
                          who you are (default $NEURATH_BOARD_AS, this Claude chat, or cli:<user>@<host>)
  --dir <folder>          a board folder of its own, not the real one (for checks)
  --json                  print the raw answer`

const fail = (msg, code = 2) => {
  process.stderr.write(`board: ${msg}\n${code === 2 ? `${USAGE}\n` : ''}`)
  process.exit(code)
}

const FLAGS = new Set(['ready', 'json', 'include-done', 'help'])
const opts = {}
const pos = []
const argv = process.argv.slice(2)
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === '-h') opts.help = true
  else if (a.startsWith('--')) {
    const [k, v] = a.slice(2).split(/=(.*)/s)
    if (FLAGS.has(k)) opts[k] = true
    else if (k === 'wait') opts.wait = v ?? (argv[i + 1] && /^\d+$/.test(argv[i + 1]) ? argv[++i] : '600')
    else {
      opts[k] = v ?? argv[++i]
      if (opts[k] === undefined) fail(`--${k} needs a value`)
    }
  } else pos.push(a)
}
if (opts.help || !pos.length) {
  process.stdout.write(`${USAGE}\n`)
  process.exit(opts.help ? 0 : 2)
}

const action = pos.shift()
const isTicket = (s) => /^(T-)?\d+$/i.test(s ?? '')
const args = {}
if (['thread', 'renew', 'release', 'complete', 'watch', 'unwatch', 'set'].includes(action)) {
  if (!isTicket(pos[0])) fail(`${action} needs a ticket (T-3)`)
  args.ticket = pos.shift()
} else if (['claim', 'post', 'schedule'].includes(action) && isTicket(pos[0])) args.ticket = pos.shift()
if (action === 'add') args.title = pos.shift()
if (action === 'unschedule') args.id = pos.shift()
if (pos.length) args.body = pos.join(' ')
const map = { ready: 'ready', label: 'label', lease: 'lease', body: 'body', schema: 'schema', in: 'in', at: 'at', pr: 'pr', note: 'note', title: 'title', id: 'id', 'include-done': 'include_done' }
for (const [k, to] of Object.entries(map)) if (opts[k] !== undefined) args[to] = opts[k]
if (opts.data !== undefined) {
  try {
    args.data = JSON.parse(opts.data)
  } catch {
    fail('--data is a JSON object')
  }
}
const list = (v) => String(v).split(',').map((s) => s.trim()).filter(Boolean)
if (opts.labels !== undefined) args.labels = list(opts.labels)
if (opts['add-labels'] !== undefined) args.add_labels = list(opts['add-labels'])
if (opts['remove-labels'] !== undefined) args.remove_labels = list(opts['remove-labels'])
if (opts['blocked-by'] !== undefined) args.blockedBy = list(opts['blocked-by'])
if (action === 'claim' && !args.ticket) args.ready = true

const harness = opts.harness ?? process.env.NEURATH_HARNESS ?? (process.env.CODEX_HOME ? 'codex' : 'cli')
const asId = opts.as ?? process.env.NEURATH_BOARD_AS ?? process.env.CLAUDE_CODE_SESSION_ID ?? `cli:${userInfo().username}@${hostname()}`
const who = { id: asId, name: opts.name ?? process.env.NEURATH_BOARD_NAME ?? null, harness }

let call
if (opts.dir) {
  const here = dirname(fileURLToPath(import.meta.url))
  const out = join(tmpdir(), `neurath-board-${process.pid}.cjs`)
  const { build } = await import('esbuild')
  await build({ entryPoints: [join(here, '..', 'src', 'backend', 'board.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'error', packages: 'external' })
  const board = createRequire(import.meta.url)(out)
  const ctx = { dir: opts.dir, repo: opts.dir }
  call = async (method, a) => {
    if (method === 'board.act') {
      board.boardTick(ctx)
      return board.boardAct(ctx, ...a)
    }
    if (method === 'coordinator.list') return []
    throw new Error(`${method} needs the backend`)
  }
} else {
  const file = process.env.HARNESS_BRIDGE_FILE || join(homedir(), '.neurath', 'bridge.json')
  if (!existsSync(file)) fail(`no Neurath backend here (${file} is missing); start Neurath, or use --dir`, 1)
  if ((statSync(file).mode & 0o077) !== 0) fail(`${file} is readable by others; refusing to use its key`, 1)
  const bridge = JSON.parse(readFileSync(file, 'utf8'))
  call = async (method, a) => {
    const origin = `http://127.0.0.1:${bridge.port}`
    const r = await fetch(`${origin}/call`, {
      method: 'POST',
      headers: { authorization: `Bearer ${bridge.token}`, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ method, args: a }),
      signal: AbortSignal.timeout(90_000)
    })
    const text = await r.text()
    if (!r.ok) throw new Error(`backend answered ${r.status}: ${text.slice(0, 200)}`)
    const reply = JSON.parse(text)
    if (!reply.ok) throw new Error(reply.error ?? `${method} failed`)
    return reply.value
  }
}

async function boardId() {
  const ref = String(opts.board ?? process.env.NEURATH_BOARD ?? 'Harness').trim()
  if (opts.dir || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(ref)) return ref
  const coords = (await call('coordinator.list', [])) ?? []
  const r = ref.toLowerCase()
  const hit = coords.find((c) => c.id === ref || (r.length >= 8 && c.id.startsWith(r))) ?? coords.find((c) => String(c.name).toLowerCase() === r)
  if (!hit) fail(`no board ${ref}; boards: ${coords.map((c) => c.name).join(', ') || '(none)'}`, 1)
  return hit.id
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const print = (v) => process.stdout.write(`${JSON.stringify(v, null, opts.json ? 0 : 2)}\n`)

try {
  const board = await boardId()
  const act = (a = args) => call('board.act', [board, action, a, who])
  const until = Date.now() + Number(opts.wait ?? 0) * 1000
  if (action === 'claim' && opts.wait) {
    for (;;) {
      const r = await act()
      if (r?.claimed || Date.now() > until) {
        print(r)
        break
      }
      await sleep(10_000)
    }
  } else if (action === 'thread' && opts.wait) {
    const first = await act()
    const seen = first.posts.length ? first.posts[first.posts.length - 1].at : ''
    for (;;) {
      await sleep(5000)
      const r = await act()
      const fresh = r.posts.filter((p) => p.at > seen)
      if (fresh.length || Date.now() > until) {
        print({ ...r, posts: fresh })
        break
      }
    }
  } else print(await act())
} catch (e) {
  fail(e.message, 1)
}
