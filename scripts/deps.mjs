#!/usr/bin/env node

import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const STORE = process.env.HARNESS_DEPS_DIR || join(homedir(), '.neurath', 'deps.noindex')
const READY = 'neurath-deps-ready'

export const depsKey = (root) => lockKey(readFileSync(join(root, 'package-lock.json'), 'utf8'))

function lockKey(text) {
  const lock = JSON.parse(text)
  delete lock.version
  if (lock.packages?.['']) delete lock.packages[''].version
  return createHash('sha256').update(`${process.platform}-${process.arch}\n${JSON.stringify(lock)}`).digest('hex').slice(0, 16)
}

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

function changed(dir) {
  try {
    return statSync(join(dir, 'node_modules/.package-lock.json')).mtimeMs > statSync(join(dir, READY)).mtimeMs + 2000
  } catch {
    return true
  }
}

export function ensureDeps(root, log = console.log) {
  const key = depsKey(root)
  const dir = join(STORE, key)
  const ready = () => {
    if (!existsSync(join(dir, 'node_modules'))) return false
    if (!changed(dir)) return true
    log(`node_modules: the install ${key} was changed by npm since it was made; setting it aside`)
    renameSync(dir, `${dir}.changed-${Date.now()}`)
    return false
  }
  if (ready()) return { dir, installed: false }
  mkdirSync(STORE, { recursive: true })
  const lock = `${dir}.lock`
  let waited = false
  for (;;) {
    try {
      mkdirSync(lock)
      writeFileSync(join(lock, 'pid'), String(process.pid))
      break
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
    if (ready()) return { dir, installed: false }
    let pid = 0
    try {
      pid = Number(readFileSync(join(lock, 'pid'), 'utf8'))
    } catch {}
    const age = (() => {
      try {
        return Date.now() - statSync(lock).mtimeMs
      } catch {
        return 0
      }
    })()
    if (pid ? !alive(pid) : age > 30000) {
      rmSync(lock, { recursive: true, force: true })
      continue
    }
    if (!waited) log(`node_modules: another task is installing ${key}; waiting for it`)
    waited = true
    sleep(1000)
  }
  try {
    if (ready()) return { dir, installed: false }
    log(`node_modules: no install matches this lockfile yet; installing ${key} once into ${STORE}`)
    const building = `${dir}.${process.pid}.tmp`
    rmSync(building, { recursive: true, force: true })
    mkdirSync(building)
    for (const f of ['package.json', 'package-lock.json']) copyFileSync(join(root, f), join(building, f))
    execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: building, stdio: ['ignore', 'inherit', 'inherit'] })
    writeFileSync(join(building, READY), `${new Date().toISOString()}\n`)
    renameSync(building, dir)
    return { dir, installed: true }
  } finally {
    rmSync(lock, { recursive: true, force: true })
  }
}

const show = (root, ref, file) => execFileSync('git', ['-C', root, 'show', `${ref}:${file}`], { encoding: 'utf8', maxBuffer: 64 << 20 })

export function depsAt(root, ref) {
  const key = lockKey(show(root, ref, 'package-lock.json'))
  const dir = join(STORE, key)
  const failed = join(STORE, `${key}.failed`)
  let pid = 0
  try {
    pid = Number(readFileSync(join(`${dir}.lock`, 'pid'), 'utf8'))
  } catch {}
  const recentFail = existsSync(failed) && Date.now() - statSync(failed).mtimeMs < 15 * 60_000
  return { key, dir, ready: existsSync(join(dir, 'node_modules')) && !changed(dir), installing: pid > 0 && alive(pid), failed: recentFail ? failed : null, log: join(STORE, `${key}.log`) }
}

export const linkedKey = (root) => {
  try {
    return basename(resolve(root, readlinkSync(join(root, 'node_modules')), '..'))
  } catch {
    return null
  }
}

export function installAtInBackground(root, ref) {
  const { log } = depsAt(root, ref)
  mkdirSync(STORE, { recursive: true })
  const out = openSync(log, 'w')
  const child = spawn(process.execPath, [join(root, 'scripts', 'deps.mjs'), '--install', ref], { cwd: root, detached: true, stdio: ['ignore', out, out] })
  closeSync(out)
  child.on('error', () => {})
  child.unref()
  return child.pid
}

function installAt(root, ref) {
  const { key } = depsAt(root, ref)
  const failed = join(STORE, `${key}.failed`)
  const tmp = mkdtempSync(join(tmpdir(), 'neurath-deps-'))
  try {
    for (const f of ['package.json', 'package-lock.json']) writeFileSync(join(tmp, f), show(root, ref, f))
    const { dir, installed } = ensureDeps(tmp)
    rmSync(failed, { force: true })
    return { key, dir, installed }
  } catch (e) {
    mkdirSync(STORE, { recursive: true })
    writeFileSync(failed, `${new Date().toISOString()} ${e.message}\n`)
    throw e
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

export function linkDeps(root, { replace = false, log = console.log } = {}) {
  const modules = join(root, 'node_modules')
  const own = existsSync(modules) && !lstatSync(modules).isSymbolicLink()
  if (own && !replace) return { linked: false, reason: `${modules} is a folder of its own; left as it is` }
  const key = depsKey(root)
  const dir = join(STORE, key)
  const { installed } = ensureDeps(root, log)
  return { ...swapModules(root, join(dir, 'node_modules')), key, installed }
}

const OWN_BACKUPS = join(homedir(), '.neurath', 'own-node_modules.noindex')
export function swapModules(root, target) {
  const modules = join(root, 'node_modules')
  const own = existsSync(modules) && !lstatSync(modules).isSymbolicLink()
  if (!own && existsSync(modules) && readlinkSync(modules) === target) return { linked: true, movedTo: null }
  const app = join(modules, '.neurath')
  if (existsSync(app) && !existsSync(join(target, '.neurath'))) execFileSync('cp', ['-Rc', app, join(target, '.neurath')])
  const next = `${modules}.${process.pid}.link`
  rmSync(next, { force: true })
  symlinkSync(target, next, 'dir')
  let movedTo = null
  if (own) {
    movedTo = join(OWN_BACKUPS, `${basename(root)}-${new Date().toISOString().replace(/[:.]/g, '-')}`)
    mkdirSync(OWN_BACKUPS, { recursive: true })
    renameSync(modules, movedTo)
  }
  renameSync(next, modules)
  return { linked: true, movedTo }
}

export function keysInUse(commands, store) {
  const keys = new Set()
  const at = `${store.replace(/\/+$/, '')}/`
  for (const line of String(commands ?? '').split('\n')) {
    let i = line.indexOf(at)
    while (i >= 0) {
      const key = line.slice(i + at.length).match(/^[0-9a-f]{16}(?=[/\s]|$)/)?.[0]
      if (key) keys.add(key)
      i = line.indexOf(at, i + at.length)
    }
  }
  return keys
}

const running = () => {
  try {
    return execFileSync('ps', ['-A', '-o', 'command='], { encoding: 'utf8', maxBuffer: 64 << 20 })
  } catch {
    return null
  }
}

export function pruneDeps(repo) {
  if (!existsSync(STORE)) return []
  const out = execFileSync('git', ['-C', repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' })
  const used = new Set()
  try {
    used.add(lockKey(execFileSync('git', ['-C', repo, 'show', 'origin/dev:package-lock.json'], { encoding: 'utf8', maxBuffer: 64 << 20 })))
  } catch {}
  for (const path of out.matchAll(/^worktree (.+)$/gm)) {
    try {
      const link = readlinkSync(join(path[1], 'node_modules'))
      if (resolve(link).startsWith(STORE)) used.add(basename(resolve(link, '..')))
    } catch {}
  }
  for (const key of keysInUse(running(), STORE)) used.add(key)
  try {
    const served = JSON.parse(readFileSync(process.env.HARNESS_PREVIEW_FILE || join(homedir(), '.neurath', 'preview.json'), 'utf8')).deps
    if (served) used.add(served)
  } catch {}
  const removed = []
  for (const name of readdirSync(STORE)) {
    const path = join(STORE, name)
    if (used.has(name)) continue
    if (/\.lock$/.test(name)) continue
    const tmp = name.match(/\.(\d+)\.tmp$/)
    if (tmp && alive(Number(tmp[1]))) continue
    if (Date.now() - statSync(path).mtimeMs < 10 * 60_000) continue
    rmSync(path, { recursive: true, force: true })
    removed.push(name)
  }
  return removed
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = resolve(import.meta.dirname, '..')
  const at = process.argv.indexOf('--install')
  if (at >= 0) {
    const ref = process.argv[at + 1] || 'origin/dev'
    const r = installAt(root, ref)
    console.log(`node_modules: install ${r.key} for ${ref} is ready${r.installed ? ' (just installed)' : ''}`)
  } else if (process.argv.includes('--prune')) {
    const removed = pruneDeps(root)
    console.log(removed.length ? `Removed ${removed.join(', ')}` : 'Nothing to prune')
  } else {
    const r = linkDeps(root, { replace: process.argv.includes('--replace') })
    console.log(r.linked ? `node_modules: shared install ${r.key}${r.installed ? ' (just installed)' : ''}` : `node_modules: ${r.reason}`)
  }
}
