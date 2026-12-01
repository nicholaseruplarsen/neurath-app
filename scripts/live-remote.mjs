#!/usr/bin/env node

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, watch, watchFile, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { changed, sources } from './live.mjs'

if (process.argv[2] !== '--watch') {
  console.error('usage: node scripts/live-remote.mjs --watch')
  process.exit(1)
}

const dev = resolve(import.meta.dirname, '..')
const home = join(homedir(), '.neurath')
const bridgeFile = join(home, 'mac-bridge.json')
const QUIET_MS = 1500

const emit = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const git = (cwd, ...args) => new Promise((done) => execFile('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 60_000 }, (e, out) => done(e ? null : out.trim())))
const read = (p) => {
  try {
    return readFileSync(p)
  } catch {
    return null
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    return
  }
  if (msg.type === 'bridge' && /^[0-9a-f]{64}$/.test(msg.token ?? '') && Number.isInteger(msg.port)) {
    const tmp = `${bridgeFile}.${process.pid}`
    writeFileSync(tmp, JSON.stringify({ port: msg.port, token: msg.token, pid: process.pid, remote: true }) + '\n', { mode: 0o600 })
    renameSync(tmp, bridgeFile)
  }
  if (msg.type === 'held' && Array.isArray(msg.held)) {
    const file = join(home, 'live-held.json')
    if (msg.held.length) writeFileSync(file, JSON.stringify({ held: msg.held, at: new Date().toISOString() }, null, 2) + '\n')
    else rmSync(file, { force: true })
  }
})
const quit = () => process.exit(0)
process.stdin.on('end', quit)
process.stdin.on('close', quit)
process.on('SIGTERM', quit)
process.on('SIGHUP', quit)
process.stdout.on('error', quit)

const sent = new Map()
const pending = new Map()
const heads = new Map()
const watchers = new Map()
const branches = new Map()
const stamps = new Map()

function stampOf(worktree, rels) {
  return rels.map((rel) => {
    try {
      const s = statSync(join(worktree, rel))
      return [rel, `${s.mtimeMs}:${s.size}`]
    } catch {
      return [rel, 'gone']
    }
  })
}

function watchTree(root, fn) {
  const dirs = new Map()
  let rewalk = null
  const add = (dir) => {
    if (dirs.has(dir)) return
    let w
    try {
      w = watch(dir, (event) => {
        fn()
        if (event === 'rename' && !rewalk)
          rewalk = setTimeout(() => {
            rewalk = null
            walk()
          }, 100)
      })
    } catch {
      return
    }
    w.on('error', () => {
      w.close()
      dirs.delete(dir)
    })
    dirs.set(dir, w)
  }
  const walk = () => {
    const seen = new Set()
    const visit = (dir) => {
      seen.add(dir)
      add(dir)
      let entries = []
      try {
        entries = readdirSync(dir, { withFileTypes: true })
      } catch {}
      for (const e of entries) if (e.isDirectory() && e.name !== 'node_modules') visit(join(dir, e.name))
    }
    visit(root)
    for (const [dir, w] of dirs)
      if (!seen.has(dir)) {
        w.close()
        dirs.delete(dir)
      }
  }
  walk()
  return { close: () => [...dirs.values()].forEach((w) => w.close()) }
}

const INTERACTIVE = join(home, 'interactive-at')
const INTERACTIVE_MS = 6000
const HOLD_MAX_MS = 15_000
const firstSave = new Map()
const sendCrossing = () => {
  try {
    return Date.now() - statSync(INTERACTIVE).mtimeMs < INTERACTIVE_MS
  } catch {
    return false
  }
}

function snap(worktree) {
  clearTimeout(pending.get(worktree))
  if (!firstSave.has(worktree)) firstSave.set(worktree, Date.now())
  pending.set(
    worktree,
    setTimeout(function flush() {
      if (sendCrossing() && Date.now() - firstSave.get(worktree) < HOLD_MAX_MS) return pending.set(worktree, setTimeout(flush, 1000))
      firstSave.delete(worktree)
      pending.delete(worktree)
      let c
      try {
        c = changed(worktree)
      } catch {
        return
      }
      if (!c) return
      const before = sent.get(worktree) ?? new Map()
      const now = new Map()
      const files = c.files.map((rel) => {
        const data = read(join(worktree, rel))
        if (!data) return { rel, gone: true }
        const sha = createHash('sha1').update(data).digest('hex')
        now.set(rel, sha)
        return before.get(rel) === sha ? { rel } : { rel, data: data.toString('base64') }
      })
      sent.set(worktree, now)
      stamps.set(worktree, new Map(stampOf(worktree, c.files)))
      emit({ type: 'snap', worktree, branch: branches.get(worktree), base: c.base, files })
    }, QUIET_MS)
  )
}

let listed = ''
async function scan() {
  let live
  try {
    live = sources(dev)
  } catch (e) {
    return process.stderr.write(`live-remote: ${e.message}\n`)
  }
  for (const w of live) if (!branches.has(w)) branches.set(w, (await git(w, 'rev-parse', '--abbrev-ref', 'HEAD')) ?? w.split('/').pop())
  const list = live.map((path) => ({ path, branch: branches.get(path) }))
  const key = JSON.stringify(list)
  if (key !== listed) emit({ type: 'worktrees', list })
  listed = key
  for (const [w, watcher] of watchers) {
    if (live.includes(w)) continue
    watcher.close()
    watchers.delete(w)
    heads.delete(w)
    sent.delete(w)
    stamps.delete(w)
    branches.delete(w)
  }
  for (const w of live) {
    if (!watchers.has(w) && existsSync(join(w, 'src'))) watchers.set(w, watchTree(join(w, 'src'), () => snap(w)))
    const head = await git(w, 'rev-parse', 'HEAD')
    if (heads.get(w) !== head) snap(w)
    heads.set(w, head)
    if (stamps.has(w) && stampOf(w, [...stamps.get(w).keys()]).some(([rel, s]) => stamps.get(w).get(rel) !== s)) snap(w)
  }
}
await scan()
setInterval(scan, 3000)

watchFile(join(home, 'follow-now'), { interval: 500 }, () => {
  let handoff = ''
  try {
    handoff = readFileSync(join(home, 'follow-now'), 'utf8').slice(0, 2000)
  } catch {}
  emit({ type: 'follow', ...(handoff.trim() ? { handoff } : {}) })
})

const LINK = join(home, 'mac-link.json')
let misses = 0
let probing = false
async function probeLink() {
  if (probing) return
  probing = true
  try {
    await probeOnce()
  } finally {
    probing = false
  }
}
async function probeOnce() {
  let b
  try {
    b = JSON.parse(readFileSync(bridgeFile, 'utf8'))
  } catch {
    return
  }
  if (b.pid !== process.pid) return
  const began = Date.now()
  try {
    const r = await fetch(`http://127.0.0.1:${b.port}/call`, {
      method: 'POST',
      headers: { authorization: `Bearer ${b.token}`, origin: `http://127.0.0.1:${b.port}`, 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'phone.link', args: [] }),
      signal: AbortSignal.timeout(20_000)
    })
    await r.text()
    misses = 0
    refused = 0
    answeredAt = Date.now()
  } catch (e) {
    misses++
    if (/ECONNREFUSED/.test(String(e?.cause?.code ?? e?.cause?.message ?? e?.message))) refused++
    else refused = 0
  }
  writeFileSync(LINK, JSON.stringify({ at: new Date().toISOString(), ms: misses ? null : Date.now() - began, misses, pid: process.pid, path: lastPath?.path ?? null }) + '\n')
  if (refused < 3 && Date.now() - answeredAt < SILENT_MS) return
  process.stderr.write(`live-remote: the bridge forward ${refused >= 3 ? 'refuses connections' : `hasn’t answered for ${Math.round((Date.now() - answeredAt) / 1000)} s`}; ending this connection\n`)
  endConnection()
}
let refused = 0
let answeredAt = Date.now()
const SILENT_MS = 5 * 60_000
function endConnection() {
  rmSync(bridgeFile, { force: true })
  try {
    if (/^sshd/.test(readFileSync(`/proc/${process.ppid}/comm`, 'utf8'))) process.kill(process.ppid, 'SIGTERM')
  } catch {}
  process.exit(0)
}
setInterval(probeLink, 15_000)

const PATH_FILE = join(home, 'mac-path.json')
const macIp = (process.env.SSH_CONNECTION ?? '').split(' ')[0] || null
const NUDGE_MS = 5 * 60_000
let lastPath = null
let nudgedAt = 0
const runCmd = (cmd, args, ms) =>
  new Promise((done) => execFile(cmd, args, { timeout: ms, encoding: 'utf8' }, (err, out) => done({ ok: !err, out: String(out ?? '').trim(), err: err ? String(err.message).split('\n')[0] : null })))
async function peerPath() {
  const st = await runCmd('tailscale', ['status', '--json'], 10_000)
  if (!st.ok) return { path: null, error: `tailscale status: ${st.err}` }
  let peers
  try {
    peers = Object.values(JSON.parse(st.out).Peer ?? {})
  } catch {
    return { path: null, error: 'tailscale status --json did not parse' }
  }
  const peer = peers.find((p) => macIp && (p.TailscaleIPs ?? []).includes(macIp))
  if (!peer) return { path: null, error: macIp ? `no Tailscale peer has ${macIp} (the ssh client)` : 'not started over ssh, so the Mac’s address is unknown' }
  return { path: peer.CurAddr ? 'direct' : 'relay', addr: peer.CurAddr || null, relay: peer.Relay || null, peerRelay: peer.PeerRelay || null, peer: peer.HostName, ip: macIp, online: !!peer.Online }
}
async function probePath() {
  try {
    if (JSON.parse(readFileSync(bridgeFile, 'utf8')).pid !== process.pid) return
  } catch {
    return
  }
  let p = await peerPath()
  let nudge = lastPath?.nudge ?? null
  if (p.path === 'relay' && Date.now() - nudgedAt > NUDGE_MS) {
    nudgedAt = Date.now()
    const r = await runCmd('tailscale', ['ping', '--c', '10', '--timeout', '3s', macIp], 45_000)
    const said = (r.out.split('\n').filter(Boolean).pop() ?? r.err ?? '').slice(0, 200)
    p = await peerPath()
    nudge = { at: new Date(nudgedAt).toISOString(), direct: p.path === 'direct', said }
  }
  const since = p.path && p.path === lastPath?.path ? lastPath.since : new Date().toISOString()
  lastPath = { at: new Date().toISOString(), ...p, since, nudge, pid: process.pid }
  writeFileSync(`${PATH_FILE}.tmp`, JSON.stringify(lastPath) + '\n')
  renameSync(`${PATH_FILE}.tmp`, PATH_FILE)
}
let pathBusy = false
const tickPath = () => {
  if (pathBusy) return
  pathBusy = true
  probePath()
    .catch((e) => process.stderr.write(`live-remote: path probe: ${e.message}\n`))
    .finally(() => (pathBusy = false))
}
setTimeout(tickPath, 2000)
setInterval(tickPath, 30_000)

async function follow() {
  await git(dev, 'fetch', '--quiet', 'origin', 'dev')
  if ((await git(dev, 'rev-parse', '--abbrev-ref', 'HEAD')) !== 'dev') return
  if ((await git(dev, 'status', '--porcelain', '--untracked-files=no')) !== '') return
  await git(dev, 'merge', '--quiet', '--ff-only', 'origin/dev')
  if (OWN.some((f) => fileSha(f) !== ownAtStart.get(f))) {
    process.stderr.write('live-remote: its own code changed in dev; ending this connection so the Mac starts the new one\n')
    endConnection()
  }
}
const OWN = ['scripts/live-remote.mjs', 'scripts/memory-sync-remote.mjs'].map((f) => join(dev, f))
const fileSha = (f) => {
  const b = read(f)
  return b ? createHash('sha1').update(b).digest('hex') : null
}
const ownAtStart = new Map(OWN.map((f) => [f, fileSha(f)]))
follow()
setInterval(follow, 60_000)

const { syncMemory } = await import('./memory-sync-remote.mjs')
const bridgeCall = async (method, args) => {
  const b = JSON.parse(readFileSync(bridgeFile, 'utf8'))
  if (b.pid !== process.pid) return { ok: false, error: 'another feed holds the bridge' }
  const r = await fetch(`http://127.0.0.1:${b.port}/call`, {
    method: 'POST',
    headers: { authorization: `Bearer ${b.token}`, origin: `http://127.0.0.1:${b.port}`, 'content-type': 'application/json' },
    body: JSON.stringify({ method, args }),
    signal: AbortSignal.timeout(30_000)
  })
  return r.json()
}
let memBusy = false
let memError = ''
const tickMemory = () => {
  if (memBusy || !existsSync(bridgeFile) || sendCrossing()) return
  memBusy = true
  syncMemory(bridgeCall)
    .then((a) => {
      memError = ''
      if (a.writes.length || a.deletes.length) process.stderr.write(`live-remote: memory: ${a.writes.length} written, ${a.deletes.length} moved to the backup\n`)
    })
    .catch((e) => {
      if (e.message !== memError) process.stderr.write(`live-remote: memory sync: ${e.message}\n`)
      memError = e.message
    })
    .finally(() => (memBusy = false))
}
setTimeout(tickMemory, 5000)
setInterval(tickMemory, 30_000)
