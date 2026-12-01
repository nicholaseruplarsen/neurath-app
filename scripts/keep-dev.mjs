#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { logEvent } from './events.mjs'
import { followRelease } from './follow-release.mjs'
import { healPreview } from './preview-heal.mjs'
import { owner } from './window-state.mjs'

const root = resolve(import.meta.dirname, '..')
const home = join(homedir(), '.neurath')
const EVERY = Number(process.env.HARNESS_KEEP_DEV_MS) || 15_000
const log = (...a) => console.log(new Date().toISOString(), ...a)

function app() {
  let pid = 0
  let checkout = ''
  try {
    ;[pid, checkout] = readFileSync(join(home, 'dev-main'), 'utf8').split('\n')
    pid = Number(pid)
  } catch {
    return null
  }
  if (!pid) return null
  try {
    return /Electron|Neurath/.test(execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8', timeout: 5000 })) ? checkout.trim() : null
  } catch {
    return null
  }
}

const electron = (dir) => {
  try {
    return JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8')).packages?.['node_modules/electron']?.version ?? null
  } catch {
    return null
  }
}
function noteStart(error) {
  try {
    writeFileSync(join(home, 'preview-start.json'), JSON.stringify({ error, at: new Date().toISOString() }) + '\n')
  } catch {}
}

function branch() {
  try {
    return execFileSync('git', ['-C', root, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', timeout: 10_000 }).trim()
  } catch {
    return ''
  }
}

let toldOffDev = ''
function guardOnDev(checkout) {
  if (!checkout || checkout === root || toldOffDev === checkout) return
  toldOffDev = checkout
  const why = `Owner's window runs its main process from ${checkout}, not the dev checkout ${root}. Something started it there: the Dock's or /Applications' Neurath.app with an old launcher, or \`npm run dev\` run in that checkout. Fix the cause with \`npm run install:app\` in ${root} (it points the launchers at dev), pin ${root}/node_modules/.neurath/Neurath.app in the Dock, then restart the window from dev.`
  log(`window off dev: ${why}`)
  logEvent('window.off-dev', { checkout, dev: root })
  const notify = spawn(process.execPath, [join(root, 'scripts', 'neurath-notify.mjs'), '--from', 'keep-dev', '--id', `window-off-dev-${checkout.replace(/\W+/g, '-')}`, '--title', 'The window is not running dev', '--body', `For Harness: ${why}`], { stdio: 'ignore', detached: true })
  notify.on('error', () => {})
  notify.unref()
}

let startedAt = 0
let child = null
let refused = ''
function check() {
  if (child && child.exitCode === null && Date.now() - startedAt < 60_000) return
  const checkout = app()
  guardOnDev(checkout)
  if (!checkout || owner()) return
  if (branch() !== 'dev') return void log(`${root} is not on dev; not starting a preview from it`)
  const [want, have] = [electron(root), electron(checkout)]
  if (want && have && want !== have) {
    const why = `Dev needs Electron ${want} and the app runs ${have}. Release dev (or install its Electron in the app checkout) to run it.`
    if (why !== refused) log(why)
    refused = why
    return noteStart(why)
  }
  refused = ''
  const dir = join(homedir(), 'Library/Logs/Neurath')
  mkdirSync(dir, { recursive: true })
  const fd = openSync(join(dir, 'branch-preview.log'), 'a')
  log('no preview owns the window; starting the dev preview')
  logEvent('window.keeper', { reason: 'no preview owns the window', by: 'keep-dev' })
  startedAt = Date.now()
  child = spawn(process.execPath, [join(root, 'scripts/preview.mjs')], { cwd: root, detached: true, stdio: ['ignore', fd, fd], env: { ...process.env, HARNESS_PREVIEW_FOLLOW_BRANCH: 'dev' } })
  closeSync(fd)
  child.on('error', (e) => log('could not start the dev preview:', e.message))
  child.on('exit', (code) => code && log(`the dev preview exited ${code}; see ~/Library/Logs/Neurath/branch-preview.log`))
  child.unref()
}

log(`keeping the dev preview running from ${root}`)
check()
setInterval(check, EVERY)

const heal = () => {
  try {
    if (branch() === 'dev') healPreview(root, log)
  } catch (e) {
    log('self-heal check failed:', e.message)
  }
}
setInterval(heal, Number(process.env.HARNESS_HEAL_MS) || 5_000)

const releaseCheck = () => {
  try {
    followRelease(root, log)
  } catch (e) {
    log('release follow failed:', e.message)
  }
}
setTimeout(releaseCheck, 20_000).unref()
setInterval(releaseCheck, Number(process.env.HARNESS_RELEASE_FOLLOW_MS) || 5 * 60_000)

const selves = ['scripts/keep-dev.mjs', 'scripts/follow-release.mjs', 'scripts/preview-heal.mjs'].map((f) => join(root, f))
const mine = selves.map((f) => readFileSync(f, 'utf8')).join('\0')
setInterval(() => {
  try {
    if (selves.map((f) => readFileSync(f, 'utf8')).join('\0') !== mine) {
      log('keep-dev or follow-release changed; restarting')
      process.exit(0)
    }
  } catch {}
}, 60_000).unref()
process.on('SIGTERM', () => process.exit(0))
