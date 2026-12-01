import { execFileSync } from 'node:child_process'
import { mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, closeSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { logEvent } from './events.mjs'

export const STATES = ['stopped', 'starting', 'live', 'stopping']
export const MOVES = {
  stopped: ['starting'],
  starting: ['live', 'stopped'],
  live: ['stopping', 'stopped'],
  stopping: ['stopped', 'live', 'starting']
}

export const previewFile = () => process.env.HARNESS_PREVIEW_FILE || join(homedir(), '.neurath', 'preview.json')
const beside = (name) => join(dirname(previewFile()), name)
export const stateFile = () => beside('window-state.json')
export const lockFile = () => beside('preview.lock')
export const nextFile = () => beside('preview.next')

const readJson = (f) => {
  try {
    return JSON.parse(readFileSync(f, 'utf8'))
  } catch {
    return null
  }
}
const writeJson = (f, v) => {
  mkdirSync(dirname(f), { recursive: true })
  const tmp = `${f}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(v, null, 2) + '\n')
  renameSync(tmp, f)
}

export function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}

const WINDOW_MAIN = /\/node_modules\/(.*\.app\/Contents\/MacOS\/Electron|electron\/dist\/electron)(\s|$)/
export function isWindowMain(command) {
  return WINDOW_MAIN.test(command) && !/--type=/.test(command) && !/\.m?js(\s|$)/.test(command)
}
export function windowProcess() {
  if (process.env.HARNESS_WINDOW_PID) return alive(Number(process.env.HARNESS_WINDOW_PID)) ? Number(process.env.HARNESS_WINDOW_PID) : null
  try {
    for (const line of execFileSync('ps', ['-A', '-o', 'pid=,command='], { encoding: 'utf8', timeout: 5000, maxBuffer: 16 * 1024 * 1024 }).split('\n')) {
      const m = line.match(/^\s*(\d+)\s+(.*)$/)
      if (m && Number(m[1]) !== process.pid && isWindowMain(m[2])) return Number(m[1])
    }
  } catch {}
  return null
}

export function isPreview(pid) {
  if (!alive(pid)) return false
  try {
    return execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8', timeout: 5000 }).includes('preview.mjs')
  } catch {
    return false
  }
}

export function readState() {
  const s = readJson(stateFile())
  return s && STATES.includes(s.state) ? s : { state: 'stopped', reason: 'no preview has run yet', since: null, seq: 0 }
}

export function currentState() {
  const s = readState()
  if (s.state !== 'stopped' && !isPreview(s.pid)) return { ...s, state: 'stopped', reason: `its owner ${s.pid} ended without saying so (was ${s.state}: ${s.reason})`, stale: true }
  return s
}

export function move(to, reason, fields = {}) {
  const cur = currentState()
  const by = process.pid
  const holder = readJson(lockFile())
  const event = { from: cur.state, to, reason, pid: by, branch: fields.branch ?? cur.branch ?? null }
  if (holder?.pid !== by) {
    logEvent('window.refused', { ...event, why: `pid ${by} does not own the window (preview.lock: ${holder?.pid ?? 'none'})` })
    return false
  }
  if (!MOVES[cur.state]?.includes(to)) {
    logEvent('window.refused', { ...event, why: `${cur.state} → ${to} is not a legal move` })
    return false
  }
  const { stale: _stale, ...rest } = cur
  writeJson(stateFile(), { ...rest, ...fields, state: to, reason, pid: by, since: new Date().toISOString(), seq: (cur.seq ?? 0) + 1 })
  logEvent('window.move', event)
  return true
}

export function owner() {
  const lock = readJson(lockFile())
  if (lock && isPreview(lock.pid)) return lock
  const p = readJson(previewFile())
  if (p && isPreview(p.pid)) return { pid: p.pid, branch: p.branch, legacy: true }
  return null
}

export function acquire(branch, may = () => false) {
  const lock = lockFile()
  mkdirSync(dirname(lock), { recursive: true })
  for (let i = 0; i < 3; i++) {
    const held = owner()
    if (held && held.pid !== process.pid && !may(held)) return held
    if (held && held.pid !== process.pid) logEvent('window.replaced', { pid: held.pid, branch: held.branch, by: process.pid, byBranch: branch })
    else if (!held) {
      const s = readState()
      if (s.state !== 'stopped') {
        logEvent('window.move', { from: s.state, to: 'stopped', reason: `its owner ${s.pid} ended without saying so`, pid: process.pid, branch: s.branch ?? null })
        writeJson(stateFile(), { ...s, state: 'stopped', reason: `its owner ${s.pid} ended without saying so (was ${s.state}: ${s.reason})`, since: new Date().toISOString(), seq: (s.seq ?? 0) + 1 })
      }
    }
    try {
      if (held || readJson(lock)) {
        writeJson(lock, { pid: process.pid, branch, at: new Date().toISOString() })
      } else {
        const fd = openSync(lock, 'wx')
        writeFileSync(fd, JSON.stringify({ pid: process.pid, branch, at: new Date().toISOString() }) + '\n')
        closeSync(fd)
      }
    } catch (e) {
      if (e.code === 'EEXIST') continue
      throw e
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
    if (readJson(lock)?.pid === process.pid) return null
  }
  return owner() ?? { pid: 0, branch: '?' }
}

export function handTo(pid, branch) {
  if (readJson(lockFile())?.pid !== process.pid) return false
  writeJson(lockFile(), { pid, branch, at: new Date().toISOString(), from: process.pid })
  return true
}

export function release() {
  if (readJson(lockFile())?.pid === process.pid) rmSync(lockFile(), { force: true })
}

export const readNext = () => readJson(nextFile())
export const announceNext = (url) => writeJson(nextFile(), { pid: process.pid, url, at: new Date().toISOString() })
export function clearNext() {
  if (readJson(nextFile())?.pid === process.pid) rmSync(nextFile(), { force: true })
}
