#!/usr/bin/env node

import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as freePort } from 'node:net'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { bridgeProxy, readBridge } from './bridge-proxy.mjs'
import { deferFullReload, leanHotUpdates, signHooks } from './hot-plugins.mjs'

const home = join(homedir(), '.neurath')
const IDLE_MS = Number(process.env.HARNESS_BROWSER_IDLE_MS) || (process.platform === 'darwin' ? 3 : 20) * 60_000

const args = process.argv.slice(2)
const serving = args[0] === '--serve'
const stopping = args.includes('--stop')
const headless = args.includes('--headless')
const target = args.find((a) => !a.startsWith('--'))
const root = realpathSync(serving ? args[1] : target === 'dev' ? devCheckout() : resolve(target ?? join(import.meta.dirname, '..')))
const stateFile = join(home, 'browser', `${root.replace(/\W+/g, '-')}.json`)

function devCheckout() {
  try {
    const p = JSON.parse(readFileSync(join(home, 'preview.json'), 'utf8'))
    if (p.branch === 'dev' && existsSync(p.root)) return p.root
  } catch {}
  const list = execFileSync('git', ['-C', resolve(import.meta.dirname, '..'), 'worktree', 'list', '--porcelain'], { encoding: 'utf8' })
  const dev = list.split('\n\n').find((b) => /^branch refs\/heads\/dev$/m.test(b))?.match(/^worktree (.+)$/m)?.[1]
  if (!dev) throw new Error('No worktree has branch dev checked out.')
  return dev
}

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const readJson = (f) => {
  try {
    return JSON.parse(readFileSync(f, 'utf8'))
  } catch {
    return null
  }
}
const running = () => {
  const s = readJson(stateFile)
  return s && alive(s.pid) ? s : null
}

if (serving) await serve()
else if (stopping) {
  const s = running()
  if (s) process.kill(s.pid, 'SIGTERM')
  console.log(s ? `Stopped the browser server for ${root}.` : `No browser server runs for ${root}.`)
} else await open()

async function open() {
  if (target === 'dev' && readBridge()?.url && !readBridge().remote) return console.log(`${root} in a browser:\n${readBridge().url}#/harness`)
  let s = running()
  if (!s) {
    mkdirSync(join(home, 'browser'), { recursive: true })
    const log = join(home, 'browser', `${basename(stateFile, '.json')}.log`)
    const child = spawn(process.execPath, [import.meta.filename, '--serve', root], { detached: true, stdio: ['ignore', openSync(log, 'a'), openSync(log, 'a')] })
    child.unref()
    for (let i = 0; i < 300 && !(s = running()); i++) await new Promise((r) => setTimeout(r, 100))
    if (!s) {
      console.error(`The browser server didn't start; see ${log}`)
      process.exit(1)
    }
  }
  const bridge = readBridge()
  const url = `${(headless && s.h2url) || s.url}/${bridge?.token ? `?bridge=${bridge.token}` : ''}#/harness`
  console.log(`${root} in a browser:\n${url}`)
  if (!bridge) console.log('No running backend has the browser bridge yet (it starts with the window’s backend), so calls will fail until one does.')
}

async function serve() {
  const { createServer } = await import('vite')
  const react = (await import('@vitejs/plugin-react')).default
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
    plugins: [signHooks(), react(), deferFullReload(), leanHotUpdates(), bridgeProxy()],
    cacheDir: join(root, 'node_modules/.vite', `${root.replace(/\W+/g, '-')}-browser`),
    server: { host: '127.0.0.1', port, strictPort: true, fs: { allow: [root, realpathSync(join(root, 'node_modules'))] } },
    clearScreen: false
  })
  await server.listen()
  const h2url = await secureTwin(server)
  writeFileSync(stateFile, JSON.stringify({ root, url: `http://127.0.0.1:${port}`, h2url, pid: process.pid }) + '\n')
  console.log(`Serving ${root} at http://127.0.0.1:${port}`)

  const stop = async () => {
    if (readJson(stateFile)?.pid === process.pid) rmSync(stateFile, { force: true })
    await server.close()
    process.exit(0)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  let seen = Date.now()
  setInterval(() => {
    if (server.ws.clients.size > 0) seen = Date.now()
    if (!existsSync(join(root, '.git')) || Date.now() - seen > IDLE_MS) stop()
  }, 10_000).unref()
}

function certificate() {
  const dir = join(home, 'browser', 'tls')
  const key = join(dir, 'key.pem')
  const cert = join(dir, 'cert.pem')
  if (!existsSync(cert)) {
    mkdirSync(dir, { recursive: true })
    const tmp = `${key}.${process.pid}`
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3650', '-subj', '/CN=127.0.0.1', '-keyout', tmp, '-out', `${cert}.${process.pid}`], { stdio: 'ignore' })
    renameSync(tmp, key)
    renameSync(`${cert}.${process.pid}`, cert)
  }
  return { key: readFileSync(key), cert: readFileSync(cert) }
}

async function secureTwin(server) {
  try {
    const { createSecureServer } = await import('node:http2')
    const h2 = createSecureServer({ ...certificate(), allowHTTP1: true }, server.middlewares)
    h2.on('upgrade', (req, socket, head) => server.httpServer.emit('upgrade', req, socket, head))
    await new Promise((done, fail) => h2.once('error', fail).listen(0, '127.0.0.1', done))
    return `https://127.0.0.1:${h2.address().port}`
  } catch (e) {
    console.error(`No HTTP/2 address for headless pages (${e.message}); they use plain HTTP, six calls at a time`)
    return null
  }
}
