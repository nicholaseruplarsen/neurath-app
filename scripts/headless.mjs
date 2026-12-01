import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { connect as connectTcp, createServer } from 'node:net'
import { homedir, hostname } from 'node:os'
import { basename, join } from 'node:path'
import { chatId, launchChromium } from './chromium.mjs'
import { logEvent } from './events.mjs'
import { chromium, webkit } from '@playwright/test'

const DIR = process.env.HARNESS_HEADLESS_DIR || join(homedir(), '.neurath', 'headless')
const SLOTS = Number(process.env.HARNESS_HEADLESS_SLOTS) || 3
const LIMIT_MS = Number(process.env.HARNESS_HEADLESS_LIMIT_MS) || (existsSync(join(homedir(), '.neurath', 'mac-bridge.json')) ? 6 : 3) * 60_000
const WAIT_MS = 10 * 60_000
const VERSION = createRequire(import.meta.url)('playwright-core/package.json').version
const INFO = join(DIR, 'server.json')
const LEASE = join(DIR, 'leases', String(process.pid))

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function tryLock(path) {
  try {
    mkdirSync(path)
    writeFileSync(join(path, 'pid'), String(process.pid))
    return true
  } catch (e) {
    if (e.code !== 'EEXIST') throw e
  }
  let holder = 0
  let age = 0
  try {
    age = Date.now() - statSync(path).mtimeMs
    holder = Number(readFileSync(join(path, 'pid'), 'utf8'))
  } catch {}
  if ((holder && !alive(holder)) || (!holder && age > 2000)) {
    rmSync(path, { recursive: true, force: true })
    return tryLock(path)
  }
  return false
}

function unlock(path) {
  try {
    if (Number(readFileSync(join(path, 'pid'), 'utf8')) === process.pid) rmSync(path, { recursive: true, force: true })
  } catch {}
}

async function lock(paths, what) {
  const started = Date.now()
  let said = false
  for (;;) {
    for (const path of paths) if (tryLock(path)) return path
    if (Date.now() - started > WAIT_MS) throw new Error(`${what} stayed busy for over ${WAIT_MS / 60_000} minutes; see ${DIR}`)
    if (!said && Date.now() - started > 1000) {
      console.error(`Waiting for ${what}…`)
      said = true
    }
    await sleep(250)
  }
}

const readInfo = () => {
  try {
    return JSON.parse(readFileSync(INFO, 'utf8'))
  } catch {
    return null
  }
}

function serverScript() {
  const dev = join(homedir(), '.neurath', 'tasks.noindex', 'dev')
  const script = join(dev, 'scripts', 'headless-server.mjs')
  try {
    if (existsSync(script) && JSON.parse(readFileSync(join(dev, 'node_modules', 'playwright-core', 'package.json'), 'utf8')).version === VERSION) return script
  } catch {}
  return join(import.meta.dirname, 'headless-server.mjs')
}

async function endpoint() {
  const start = await lock([join(DIR, 'start.lock')], 'another agent starting the shared headless browser')
  try {
    const running = readInfo()
    if (running && alive(running.pid) && running.version === VERSION) return running.wsEndpoint
    if (running && alive(running.pid)) process.kill(running.pid, 'SIGTERM')
    rmSync(INFO, { force: true })
    const child = spawn(process.execPath, [serverScript(), DIR, VERSION], { detached: true, stdio: 'ignore' })
    child.unref()
    const started = Date.now()
    for (;;) {
      const info = readInfo()
      if (info?.pid === child.pid) return info.wsEndpoint
      if (child.exitCode !== null || Date.now() - started > 30_000) throw new Error('The shared headless browser did not start')
      await sleep(50)
    }
  } finally {
    unlock(start)
  }
}

async function connect() {
  try {
    return await chromium.connect(await endpoint(), { timeout: 15_000 })
  } catch {
    const stale = readInfo()
    if (stale && alive(stale.pid)) process.kill(stale.pid, 'SIGTERM')
    rmSync(INFO, { force: true })
    return chromium.connect(await endpoint(), { timeout: 15_000 })
  }
}

const SSH = process.env.HARNESS_HEADLESS_SSH || 'ssh'
const sshOpts = ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', '-o', 'ControlMaster=no', '-o', 'ControlPath=none']

function lender() {
  if (process.env.HARNESS_HEADLESS_HOST === '') return null
  if (process.env.HARNESS_HEADLESS_HOST) return { host: process.env.HARNESS_HEADLESS_HOST, dir: process.env.HARNESS_HEADLESS_HOST_DIR || join(homedir(), '.neurath', 'tasks.noindex', 'dev') }
  if (process.platform !== 'darwin' || process.env.HARNESS_HEADLESS_BORROW !== '1') return null
  try {
    const hosts = JSON.parse(readFileSync(process.env.HARNESS_HOSTS_FILE || join(homedir(), '.neurath', 'hosts.json'), 'utf8'))
    const [host, s] = Object.entries(hosts).find(([h, s]) => /^[A-Za-z0-9][\w.-]*$/.test(h) && typeof s?.neurath === 'string' && s.neurath.startsWith('/')) ?? []
    return host ? { host, dir: s.neurath } : null
  } catch {
    return null
  }
}

const freePort = () =>
  new Promise((done, fail) => {
    const s = createServer()
    s.once('error', fail)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => done(port))
    })
  })

const answers = (port) =>
  new Promise((done) => {
    const c = connectTcp(port, '127.0.0.1', () => {
      c.destroy()
      done(true)
    })
    c.once('error', () => done(false))
  })

async function borrow({ host, dir }) {
  const kids = []
  const end = () => kids.forEach((k) => k.exitCode === null && k.kill())
  try {
    const cmd = `cd '${dir.replace(/'/g, `'\\''`)}' && exec node scripts/headless.mjs --lend ${VERSION}`
    const lend = spawn(SSH, [...sshOpts, host, cmd], { stdio: ['pipe', 'pipe', 'pipe'] })
    kids.push(lend)
    lend.stdin.on('error', () => undefined)
    let err = ''
    lend.stderr.on('data', (d) => {
      err += d
      if (/Waiting for/.test(String(d))) process.stderr.write(`${host}: ${d}`)
    })
    const reply = await new Promise((done) => {
      let buf = ''
      lend.stdout.on('data', (d) => {
        buf += d
        const nl = buf.indexOf('\n')
        if (nl >= 0) done(buf.slice(0, nl))
      })
      lend.once('exit', (code) => done(`{"error":"ssh ${host} exited ${code}: ${err.trim().split('\n').pop()?.replace(/"/g, "'") ?? ''}"}`))
      setTimeout(() => done('{"error":"no answer within the wait"}'), WAIT_MS + 30_000)
    })
    const r = JSON.parse(reply)
    if (r.error) throw new Error(r.error)
    const { port: remotePort, pathname } = new URL(r.wsEndpoint)
    const port = await freePort()
    const fwd = spawn(SSH, [...sshOpts, '-N', '-o', 'ExitOnForwardFailure=yes', '-L', `127.0.0.1:${port}:127.0.0.1:${remotePort}`, host], { stdio: 'ignore' })
    kids.push(fwd)
    for (let i = 0; !(await answers(port)); i++) {
      if (fwd.exitCode !== null || i > 100) throw new Error(`the port forward to ${host} didn't open`)
      await sleep(100)
    }
    const browser = await chromium.connect(`ws://127.0.0.1:${port}${pathname}`, { timeout: 15_000, exposeNetwork: '<loopback>' })
    browser.once('disconnected', end)
    return { browser, end }
  } catch (e) {
    end()
    return { why: e.message }
  }
}

async function lendOut(version) {
  const say = (o) => process.stdout.write(JSON.stringify(o) + '\n')
  if (version !== VERSION) return say({ error: `Playwright ${VERSION} on ${hostname()}, ${version} on the caller` })
  mkdirSync(join(DIR, 'leases'), { recursive: true })
  const slot = await lock(Array.from({ length: SLOTS }, (_, i) => join(DIR, `slot-${i}`)), `a free headless browser slot (${SLOTS} in use)`)
  writeFileSync(LEASE, chatId())
  const release = () => {
    unlock(slot)
    rmSync(LEASE, { force: true })
  }
  process.once('exit', release)
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => process.exit(0))
  setTimeout(() => process.exit(124), LIMIT_MS + 60_000).unref()
  try {
    say({ wsEndpoint: await endpoint() })
  } catch (e) {
    say({ error: e.message })
    process.exit(1)
  }
  process.stdin.on('close', () => process.exit(0)).on('end', () => process.exit(0)).resume()
}

if (process.argv[2] === '--lend' && process.argv[1] && realpathSync(process.argv[1]) === realpathSync(import.meta.filename)) await lendOut(process.argv[3])

function acceptOwnCertificate(browser) {
  const newContext = browser.newContext.bind(browser)
  const newPage = browser.newPage.bind(browser)
  browser.newContext = (o = {}) => newContext({ ignoreHTTPSErrors: true, ...o })
  browser.newPage = (o = {}) => newPage({ ignoreHTTPSErrors: true, ...o })
  return browser
}

export async function withBrowser(fn, options = {}) {
  const { engine, ...launch } = options
  const from = !engine && !Object.keys(launch).length ? lender() : null
  const borrowed = from ? await borrow(from) : null
  if (borrowed?.why) console.error(`Headless browser runs on this Mac: ${from.host} can't lend one (${borrowed.why}).`)
  const remote = borrowed?.browser ? borrowed : null
  mkdirSync(join(DIR, 'leases'), { recursive: true })
  const slot = remote ? null : await lock(Array.from({ length: SLOTS }, (_, i) => join(DIR, `slot-${i}`)), `a free headless browser slot (${SLOTS} in use)`)
  if (!remote) writeFileSync(LEASE, chatId())
  let browser = remote?.browser ?? null
  const release = () => {
    remote?.end()
    if (!slot) return
    unlock(slot)
    rmSync(LEASE, { force: true })
  }
  const quit = () => {
    browser?.close().catch(() => undefined)
    release()
  }
  const onSignal = (sig) => {
    quit()
    process.exit(sig === 'SIGINT' ? 130 : 143)
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)
  process.once('exit', release)
  const limitMs = remote && !process.env.HARNESS_HEADLESS_LIMIT_MS ? Math.max(LIMIT_MS, 6 * 60_000) : LIMIT_MS
  const limit = setTimeout(() => {
    console.error(`The headless browser ran over ${limitMs / 1000} s and was closed`)
    quit()
    process.exit(124)
  }, limitMs)
  const began = Date.now()
  let ok = false
  try {
    browser ??= engine === 'webkit' ? await webkit.launch(launch) : Object.keys(launch).length ? await launchChromium(launch) : await connect()
    const r = await fn(acceptOwnCertificate(browser))
    ok = true
    return r
  } finally {
    clearTimeout(limit)
    await browser?.close().catch(() => undefined)
    release()
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    logEvent('browser.run', { script: basename(process.argv[1] ?? ''), cwd: process.cwd(), ms: Date.now() - began, ok, host: hostname(), browserHost: remote ? from.host : hostname(), chat: chatId() })
  }
}
