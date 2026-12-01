#!/usr/bin/env node

import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, unwatchFile, watchFile, writeFileSync } from 'node:fs'
import { createServer as freePort } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { bridgeProxy } from './bridge-proxy.mjs'
import { FOLLOW_POLL_MS } from './deliver-guard.mjs'
import { freshPresence, guardHere } from './window-presence.mjs'
import { depsAt, installAtInBackground, linkDeps, linkedKey, swapModules } from './deps.mjs'
import { deferFullReload, leanHotUpdates, reportOverlay, signHooks } from './hot-plugins.mjs'
import { overlayFile, previewCode } from './preview-heal.mjs'
import { logEvent } from './events.mjs'
import { warmRenderer } from './warm.mjs'
import { acquire, alive, announceNext, clearNext, currentState, handTo, isPreview, move, nextFile, owner, readNext, release, windowProcess } from './window-state.mjs'

const root = resolve(import.meta.dirname, '..')
const file = process.env.HARNESS_PREVIEW_FILE || join(homedir(), '.neurath', 'preview.json')
const branch = execFileSync('git', ['-C', root, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function depsProblem() {
  const modules = join(root, 'node_modules')
  if (existsSync(modules) && !lstatSync(modules).isSymbolicLink()) return null
  const ref = process.env.HARNESS_PREVIEW_DEPS_REF || 'HEAD'
  const want = depsAt(root, ref)
  if (want.ready) {
    if (linkedKey(root) === want.key && existsSync(modules)) return null
    const r = ref === 'HEAD' ? linkDeps(root) : swapModules(root, join(want.dir, 'node_modules'))
    logEvent('window.deps-linked', { key: want.key, linked: r.linked, by: 'preview', ref })
    console.log(r.linked ? `node_modules now links the shared install ${want.key}, the one ${branch}'s lockfile needs` : `node_modules not relinked: ${r.reason}`)
    return null
  }
  if (want.failed) return `Installing ${branch}'s dependencies (${want.key}) failed; see ${want.log}, then delete ${want.failed} and the preview retries by itself (or run \`npm run deps\` in ${root}).`
  if (!want.installing) {
    installAtInBackground(root, ref)
    logEvent('window.deps-install', { key: want.key, by: 'preview' })
  }
  return `Installing ${branch}'s dependencies (${want.key}) into the shared store first (see ${want.log}); the dev preview starts by itself once they are ready, or run \`npm run deps\` in ${root} to wait for it.`
}
const blocked = depsProblem()
if (blocked) {
  console.log(blocked)
  try {
    writeFileSync(join(dirname(file), 'preview-start.json'), JSON.stringify({ error: blocked, at: new Date().toISOString() }) + '\n')
  } catch {}
  process.exit(1)
}
const servedKey = linkedKey(root) ?? 'own'
const code = previewCode(root)
const { createServer } = await import('vite')
const { default: react } = await import('@vitejs/plugin-react')

const succeeds = Number(process.env.HARNESS_PREVIEW_SUCCEEDS) || 0
const replaceDev = process.env.HARNESS_PREVIEW_REPLACE_DEV === '1'
const may = (held) => held.branch !== 'dev' || (branch !== 'dev' && replaceDev)
if (!succeeds) {
  const held = acquire(branch, may)
  if (held) {
    logEvent('window.refused', { from: currentState().state, to: 'starting', reason: `start a ${branch} preview`, pid: process.pid, branch, why: `owned by the ${held.branch} preview ${held.pid}` })
    console.log(
      held.branch === 'dev' && branch !== 'dev'
        ? `The window is on dev and stays there; ${branch} is not previewed. Ship it into dev to show it.`
        : `A ${held.branch} preview (pid ${held.pid}) already owns the window, so this one does not start. To restart it, call preview.restart.`
    )
    process.exit(0)
  }
}

const port = await new Promise((done, fail) => {
  const s = freePort()
  s.once('error', fail)
  s.listen(0, '127.0.0.1', () => {
    const { port } = s.address()
    s.close(() => done(port))
  })
})

const server = await createServer({
  configFile: false,
  root: join(root, 'src/renderer'),
  resolve: { alias: { '@': join(root, 'src/renderer/src') } },
  plugins: [
    signHooks(),
    react(),
    deferFullReload(),
    reportOverlay(overlayFile()),
    leanHotUpdates(),
    bridgeProxy(),
    {
      name: 'neurath-preview-hmr',
      transformIndexHtml: (html) => html.replace("default-src 'self';", `default-src 'self'; connect-src 'self' ws://127.0.0.1:${port};`)
    }
  ],
  cacheDir: join(root, 'node_modules/.vite', root.replace(/\W+/g, '-')),
  server: { host: '127.0.0.1', port, strictPort: true, hmr: { host: '127.0.0.1', port, clientPort: port }, fs: { allow: [root, realpathSync(join(root, 'node_modules'))] } },
  clearScreen: false
})
await server.listen()
const url = `http://127.0.0.1:${port}`

const SHOWN = ['src/renderer', 'src/shared']
function rendererContentFingerprint() {
  try {
    const run = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 10000, maxBuffer: 64 * 1024 * 1024 })
    const blobs = new Map()
    for (const l of run('ls-files', '-z', '-s', '--', ...SHOWN).split('\0').filter(Boolean)) blobs.set(l.slice(l.indexOf('\t') + 1), l.split(' ')[1])
    const changed = [...new Set(run('ls-files', '-z', '-m', '-o', '--exclude-standard', '--', ...SHOWN).split('\0').filter(Boolean))]
    const present = changed.filter((rel) => existsSync(join(root, rel)))
    for (const rel of changed) blobs.delete(rel)
    if (present.length) run('hash-object', '--no-filters', '--', ...present).split('\n').forEach((sha, i) => blobs.set(present[i], sha.trim()))
    const h = createHash('sha1')
    for (const rel of [...blobs.keys()].sort()) h.update(`${rel}\0${blobs.get(rel)}\n`)
    return h.digest('hex').slice(0, 16)
  } catch {
    return null
  }
}
server.ws.on('neurath:fingerprint?', (data, client) => client.send('neurath:fingerprint', { id: data?.id ?? null, fp: rendererContentFingerprint() }))

if (succeeds) {
  const warm = await warmRenderer(server, { limitMs: 60_000 }).catch((e) => ({ modules: 0, ms: 0, complete: false, error: e.message }))
  logEvent('window.warm', { pid: process.pid, branch, ...warm })
  console.log(`Warmed ${warm.modules} renderer modules in ${warm.ms} ms${warm.complete ? '' : ' (stopped early)'} before taking the window`)
  await takeOver(succeeds)
}

async function takeOver(pid) {
  announceNext(url)
  const graceMs = Number(process.env.HARNESS_PREVIEW_GRACE_MS) || 15000
  const until = Date.now() + graceMs
  const holds = () => owner()?.pid === pid
  while (holds() && Date.now() < until) await sleep(250)
  if (holds()) {
    logEvent('window.forced', { pid, by: process.pid, branch, why: `it did not hand over within ${graceMs / 1000} s; ending it` })
    try {
      process.kill(pid, 'SIGTERM')
    } catch {}
    for (let i = 0; i < 20 && isPreview(pid); i++) await sleep(250)
    if (isPreview(pid)) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {}
      for (let i = 0; i < 20 && alive(pid); i++) await sleep(250)
    }
  }
  const held = acquire(branch, (h) => h.pid === pid)
  clearNext()
  if (held) {
    logEvent('window.refused', { from: currentState().state, to: 'starting', reason: `restart of ${pid}`, pid: process.pid, branch, why: `owned by the ${held.branch} preview ${held.pid}` })
    console.log(`The ${held.branch} preview ${held.pid} took the window meanwhile; this one stops.`)
    await server.close()
    process.exit(0)
  }
}

move('starting', succeeds ? `restart: takes over from ${succeeds}` : `start a ${branch} preview`, { branch, root, url })
mkdirSync(dirname(file), { recursive: true })
writeFileSync(file, JSON.stringify({ branch, root, url, pid: process.pid, deps: servedKey, code }, null, 2) + '\n')
move('live', `serving ${branch} at ${url}`, { branch, root, url })
console.log(`Previewing ${branch} in the Neurath window (renderer ${url}). Ctrl+C to go back to the release.`)

const following = process.env.HARNESS_PREVIEW_FOLLOW_BRANCH === 'dev' && branch === 'dev'
let done = false
let draining = false
let stopLive = null
const startedAt = Date.now()
const logStop = (reason, extra = {}) => logEvent('window.stop', { pid: process.pid, branch, reason, upS: Math.round((Date.now() - startedAt) / 1000), clients: server.ws.clients.size, ...extra })
const stop = async (reason) => {
  if (draining) {
    logStop(`${reason} while draining`)
    process.exit(0)
  }
  if (done) return
  done = true
  logStop(reason)
  const mine = ours()
  const owns = owner()?.pid === process.pid
  if (owns) move('stopping', reason)
  else logEvent('window.exit', { pid: process.pid, branch, reason })
  if (mine) rmSync(file, { force: true })
  if (following && mine) {
    try {
      stopLive?.()
    } catch {}
    try {
      ;(await import('./live.mjs')).clearAll(root)
    } catch {}
    rmSync(join(homedir(), '.neurath', 'live-held.json'), { force: true })
  }
  if (owns) {
    move('stopped', reason)
    release()
  }
  await server.close()
  process.exit(0)
}
process.on('SIGINT', () => stop('signal SIGINT'))
process.on('SIGTERM', () => stop('signal SIGTERM'))
process.on('SIGHUP', () => stop('signal SIGHUP'))
process.on('uncaughtException', (e) => {
  console.error(e)
  logStop(`crashed: ${String(e?.message ?? e).slice(0, 300)}`)
  process.exit(1)
})

function ours() {
  try {
    return JSON.parse(readFileSync(file, 'utf8')).pid === process.pid
  } catch {
    return false
  }
}

let handing = false
const DRAIN_MAX_MS = Number(process.env.HARNESS_PREVIEW_DRAIN_MS) || 30 * 60_000
const handOver = async () => {
  const next = readNext()
  if (done || handing || !next || next.pid === process.pid || !alive(next.pid) || owner()?.pid !== process.pid) return
  handing = true
  move('stopping', `restart: handing over to ${next.pid}`)
  handTo(next.pid, branch)
  const until = Date.now() + 20000
  while (Date.now() < until && !(alive(next.pid) && !ours() && owner()?.pid === next.pid)) await sleep(200)
  if (!ours()) {
    done = true
    draining = true
    logEvent('window.handover', { from: process.pid, to: next.pid, branch })
    try {
      stopLive?.()
    } catch {}
    const drainUntil = Date.now() + DRAIN_MAX_MS
    while (server.ws.clients.size > 0 && Date.now() < drainUntil) await sleep(1000)
    logStop(server.ws.clients.size ? 'handed over; its window had not swapped within the drain limit' : 'handed over; its window swapped to the successor', { to: next.pid })
    await server.close()
    process.exit(0)
  }
  handing = false
  if (!acquire(branch, (h) => h.pid === next.pid)) move('live', `restart failed: successor ${next.pid} did not take over`)
}
watchFile(nextFile(), { interval: 500 }, () => void handOver()).unref()

setInterval(() => {
  if (handing || done) return
  if (!existsSync(join(root, '.git'))) return stop('its worktree was removed')
  if (!ours() || owner()?.pid !== process.pid) {
    console.log('Another preview replaced this one; stopping.')
    stop(`replaced by preview ${owner()?.pid ?? '?'}`)
  }
}, Number(process.env.HARNESS_PREVIEW_POLL_MS) || 2000).unref()

let seen = Date.now()
let tick = Date.now()
let everShown = false
let holding = false
const IDLE_MS = Number(process.env.HARNESS_PREVIEW_IDLE_MS) || 60000
const UNSHOWN_MS = Number(process.env.HARNESS_PREVIEW_UNSHOWN_MS) || 30 * 60_000
setInterval(() => {
  if (Date.now() - tick > 30000) seen = Date.now()
  tick = Date.now()
  if (server.ws.clients.size > 0) {
    if (holding) logEvent('window.idle-hold', { pid: process.pid, branch, reason: 'its window reconnected' })
    holding = false
    seen = Date.now()
    everShown = true
    return
  }
  if (handing || done) return
  if (everShown && Date.now() - seen > IDLE_MS) {
    const win = windowProcess()
    if (win) {
      if (!holding) logEvent('window.idle-hold', { pid: process.pid, branch, window: win, reason: `no window connected for ${Math.round(IDLE_MS / 1000)} s, but the window process is alive (asleep or reconnecting): staying up` })
      holding = true
      return
    }
    console.log('No window has shown this preview for a minute; stopping.')
    stop('idle: its window closed or left it a minute ago')
  } else if (!everShown && Date.now() - seen > UNSHOWN_MS) {
    const mins = Math.round(UNSHOWN_MS / 60_000)
    console.log(`No window has loaded this preview in ${mins} minutes; stopping.`)
    stop(`idle: no window loaded it within ${mins} minutes of starting`)
  }
}, 5000).unref()
process.on('exit', () => unwatchFile(nextFile()))

if (following) {
  const { startLive } = await import('./live.mjs')
  let { fetchDev, followDev, servingDeps } = await import('./live.mjs')
  let restartedAt = 0
  const restartOnto = (key) => {
    if (handing || done) return 'a handover is already under way'
    if (Date.now() - restartedAt < 2 * 60_000) return `a successor was started ${Math.round((Date.now() - restartedAt) / 1000)} s ago`
    restartedAt = Date.now()
    const child = spawn(process.execPath, [join(root, 'scripts', 'preview.mjs')], {
      cwd: root,
      detached: true,
      stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', HARNESS_PREVIEW_SUCCEEDS: String(process.pid), HARNESS_PREVIEW_FOLLOW_BRANCH: 'dev', HARNESS_PREVIEW_DEPS_REF: 'origin/dev' }
    })
    child.on('error', (e) => console.log(`Dev follower: starting a successor on ${key} failed: ${e.message}`))
    child.unref()
    console.log(`Dev follower: origin/dev needs dependencies ${key}, this dev server runs on ${servedKey}; handing the window to successor ${child.pid} before merging`)
    return null
  }
  servingDeps(servedKey === 'own' ? null : servedKey, restartOnto)
  let last = ''
  let busy = false
  const PAUSE_ALERT_MS = Number(process.env.HARNESS_PAUSE_ALERT_MS) || 2 * 60_000
  let paused = { state: '', since: 0, told: false }
  const alertPause = (state) => {
    if (!state.startsWith('paused')) return void (paused = { state: '', since: 0, told: false })
    const why = state.replace(/ \(saved as [^)]*\)$/, '')
    if (paused.state !== why) paused = { state: why, since: Date.now(), told: false }
    if (paused.told || Date.now() - paused.since < PAUSE_ALERT_MS) return
    paused.told = true
    const mins = Math.round((Date.now() - paused.since) / 60_000)
    const body = `For Harness: the dev checkout has stopped following origin/dev for ${mins} min, so merges don't reach Owner's window (it shows a "dev paused" tag). Dev ${state}. See ~/.neurath/dev-follow.json on the Mac. Copies the live mirror left behind are put back by itself, so what is named here is a real edit in the dev checkout (kept under the refs/neurath/saved/ ref named, if any).`
    const notify = spawn(process.execPath, [join(root, 'scripts', 'neurath-notify.mjs'), '--from', 'dev-follow', '--id', `dev-paused-${createHash('sha1').update(paused.state).digest('hex').slice(0, 12)}`, '--title', 'Dev paused: the window is not getting merges', '--body', body], { stdio: 'ignore', detached: true })
    notify.on('error', () => {})
    notify.unref()
    logEvent('window.follow-alert', { state, minutes: mins })
  }
  let fetchFailingSince = 0
  let wokeAt = 0
  let wakeRetry = null
  const WAKE_RETRY_MS = 10_000
  const update = async () => {
    if (!ours() || busy) return
    busy = true
    let state
    let fetched = false
    try {
      fetched = await fetchDev(root)
      if (guardHere()) await freshPresence()
      state = followDev(root, { fetch: false })
    } catch (e) {
      state = `paused: ${e.message}`
    } finally {
      busy = false
    }
    if (!fetched && !fetchFailingSince) {
      fetchFailingSince = Date.now()
      logEvent('window.fetch-failed', { state })
    } else if (fetched && fetchFailingSince) {
      logEvent('window.fetch-ok', { failedMs: Date.now() - fetchFailingSince, state })
      fetchFailingSince = 0
    }
    if (!fetched && wokeAt && Date.now() - wokeAt < 3 * 60_000 && !wakeRetry) {
      wakeRetry = setTimeout(() => {
        wakeRetry = null
        update()
      }, WAKE_RETRY_MS)
      wakeRetry.unref()
    }
    if (fetched) wokeAt = 0
    if (state !== last && state !== 'up to date') console.log(`Dev: ${state}`)
    if (state !== last && state.startsWith('paused')) logEvent('window.follow', { state })
    last = state
    alertPause(state)
    let head = ''
    try {
      head = execFileSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', timeout: 10000 }).trim()
    } catch {}
    const iso = (ms) => (ms ? new Date(ms).toISOString() : null)
    try {
      const followFile = join(homedir(), '.neurath', 'dev-follow.json')
      writeFileSync(`${followFile}.${process.pid}.tmp`, JSON.stringify({ state, head, at: new Date().toISOString(), pausedSince: iso(paused.since), fetchFailingSince: iso(fetchFailingSince) }) + '\n')
      renameSync(`${followFile}.${process.pid}.tmp`, followFile)
    } catch {}
  }
  update()
  setInterval(update, FOLLOW_POLL_MS).unref()
  let ticked = Date.now()
  setInterval(() => {
    const now = Date.now()
    if (now - ticked > 30_000) {
      logEvent('window.wake', { sleptMs: now - ticked })
      wokeAt = now
      update()
    }
    ticked = now
  }, 5000).unref()
  watchFile(join(homedir(), '.neurath', 'follow-now'), { interval: 500 }, update).unref()
  watchFile(join(homedir(), '.neurath', 'follow-restart'), { interval: 500 }, async () => {
    try {
      const fresh = await import(`./live.mjs?restart=${Date.now()}`)
      ;({ fetchDev, followDev, servingDeps } = fresh)
      servingDeps(servedKey === 'own' ? null : servedKey, restartOnto)
    } catch (e) {
      console.log(`Dev follower: reloading live.mjs failed, keeping the old code: ${e.message}`)
    }
    last = ''
    paused = { state: '', since: 0, told: false }
    fetchFailingSince = 0
    busy = false
    logEvent('window.follow-restart', { pid: process.pid })
    update()
  }).unref()
  if (process.env.HARNESS_LIVE !== '0') {
    stopLive = startLive(root)
    const { heldBack, onHeldBack } = await import('./live.mjs')
    const heldFile = join(homedir(), '.neurath', 'live-held.json')
    const tell = (held, client) => (client ?? server.ws).send('neurath:live-held', held)
    const save = (held) => {
      try {
        if (held.length) writeFileSync(heldFile, JSON.stringify({ held, at: new Date().toISOString() }, null, 2) + '\n')
        else rmSync(heldFile, { force: true })
      } catch {}
    }
    save([])
    onHeldBack((held) => {
      save(held)
      tell(held)
    })
    server.ws.on('neurath:live-held?', (_, client) => tell(heldBack(), client))
    const { gateState, restartNow } = await import('./live.mjs')
    let gateSaid = ''
    const tellGate = (client) => {
      const g = gateState(root)
      const said = JSON.stringify(g)
      if (!client && said === gateSaid) return
      gateSaid = said
      ;(client ?? server.ws).send('neurath:gate', g)
    }
    setInterval(() => tellGate(), 2000).unref()
    server.ws.on('neurath:gate?', (_, client) => tellGate(client))
    server.ws.on('neurath:restart-now', () => {
      try {
        const state = restartNow(root)
        if (state) console.log(`Dev: ${state} (Restart now)`)
      } catch (e) {
        console.log(`live: Restart now failed: ${e.message}`)
      }
      update()
      tellGate()
    })
    const { renderError } = await import('./live.mjs')
    server.ws.on('neurath:render-error', (data) => {
      if (draining) return
      try {
        const did = renderError(root, data ?? {})
        if (did.length) console.log(`live: ${did.join(' ')}`)
      } catch (e) {
        console.log(`live: render error report failed: ${e.message}`)
      }
    })
  }
}
