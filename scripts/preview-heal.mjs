import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { STORE, linkedKey } from './deps.mjs'
import { logEvent } from './events.mjs'

export const PREVIEW_CODE = ['scripts/preview.mjs', 'scripts/hot-plugins.mjs', 'scripts/window-state.mjs', 'scripts/deps.mjs']
export const overlayFile = () => process.env.HARNESS_OVERLAY_FILE || join(homedir(), '.neurath', 'window-overlay.json')

export const RESTART_GAP_MS = 60_000
export const RESTART_WINDOW_MS = 10 * 60_000
export const RESTARTS_BEFORE_ALERT = 2
export const OTHER_OVERLAY_ALERT_MS = 60_000

export function isDepsFailure(message) {
  const m = String(message ?? '')
  if (/Failed to resolve entry for package/i.test(m)) return true
  const spec = m.match(/Failed to resolve import ["']([^"']+)["']/i)?.[1]
  if (spec) return !/^(\.|\/|@\/|~\/)/.test(spec)
  if (/(deps\.noindex|node_modules)/.test(m) && /(ENOENT|no such file|Cannot find (module|package)|does the file exist|does not exist)/i.test(m)) return true
  return false
}

function problemOf(s) {
  const p = s.preview
  if (s.servedGone) return { kind: 'deps', why: `its dependencies folder ${p.deps} was deleted, so every import Vite has not cached fails` }
  if (!p.deps) return { kind: 'code', why: 'it runs a preview.mjs from before self-heal (it does not report which dependencies it serves)' }
  if (p.deps !== 'own' && s.linked && s.linkedReady && s.linked !== p.deps) return { kind: 'deps', why: `node_modules now links ${s.linked}, but its Vite still resolves from ${p.deps}` }
  const o = s.overlay && s.overlay.pid === p.pid ? s.overlay : null
  if (o && isDepsFailure(o.message)) return { kind: 'deps', why: `the window shows an import failure: ${o.message.split('\n')[0].slice(0, 200)}` }
  if (s.code && p.code && s.code !== p.code) return { kind: 'code', why: 'preview.mjs or a module it loads once changed since it started, so its own fixes are not running' }
  if (o && s.now - o.at >= OTHER_OVERLAY_ALERT_MS) return { kind: 'other', why: `the window has shown a Vite error overlay for ${Math.round((s.now - o.at) / 1000)} s: ${o.message.split('\n')[0].slice(0, 200)}` }
  return null
}

export function healPlan(s) {
  const memory = { restarts: (s.memory?.restarts ?? []).filter((r) => s.now - r.at < RESTART_WINDOW_MS), alerted: s.memory?.alerted ?? null }
  if (!s.preview || s.handing) return { do: null, memory }
  const problem = problemOf(s)
  if (!problem) return { do: null, memory: { ...memory, alerted: null } }
  const sig = `${problem.kind}:${problem.why.replace(/\d+ s:/, '')}`
  const tellOnce = (why) => (memory.alerted === sig ? { do: null, memory } : { do: 'alert', why, sig, memory: { ...memory, alerted: sig } })
  if (problem.kind === 'other') return tellOnce(`${problem.why}. Restarting the preview does not fix a code error; the file it names needs fixing.`)
  const last = memory.restarts.at(-1)
  if (last && s.now - last.at < RESTART_GAP_MS) return { do: null, memory }
  if (memory.restarts.length >= RESTARTS_BEFORE_ALERT)
    return tellOnce(`the dev preview was restarted ${memory.restarts.length} times in ${RESTART_WINDOW_MS / 60_000} min and the problem is still there: ${problem.why}`)
  return { do: 'restart', why: problem.why, kind: problem.kind, memory: { ...memory, restarts: [...memory.restarts, { at: s.now, why: problem.why, from: s.preview.pid }] } }
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}

export function previewCode(root) {
  const h = createHash('sha1')
  for (const rel of PREVIEW_CODE) {
    try {
      h.update(readFileSync(join(root, rel)))
    } catch {}
  }
  return h.digest('hex').slice(0, 16)
}

export function healState(root, memory, now = Date.now()) {
  const home = join(homedir(), '.neurath')
  const p = readJson(process.env.HARNESS_PREVIEW_FILE || join(home, 'preview.json'))
  const preview = p && p.branch === 'dev' && p.root === root && alive(p.pid) ? p : null
  const next = readJson(join(home, 'preview.next'))
  const linked = linkedKey(root)
  const overlay = readJson(overlayFile())
  return {
    now,
    preview,
    handing: Boolean(next && next.pid !== preview?.pid && alive(next.pid)),
    servedGone: /^[0-9a-f]{16}$/.test(preview?.deps ?? '') && !existsSync(join(STORE, preview.deps, 'node_modules')),
    linked,
    linkedReady: Boolean(linked) && existsSync(join(STORE, linked, 'node_modules')),
    code: previewCode(root),
    overlay: overlay && Number.isFinite(Date.parse(overlay.at)) ? { ...overlay, at: Date.parse(overlay.at) } : null,
    memory
  }
}

function restart(root, pid, why) {
  const dir = join(homedir(), 'Library/Logs/Neurath')
  mkdirSync(dir, { recursive: true })
  const fd = openSync(join(dir, 'branch-preview.log'), 'a')
  const env = { ...process.env, HARNESS_PREVIEW_SUCCEEDS: String(pid), HARNESS_PREVIEW_FOLLOW_BRANCH: 'dev' }
  delete env.HARNESS_PREVIEW_DEPS_REF
  const child = spawn(process.execPath, [join(root, 'scripts/preview.mjs')], { cwd: root, detached: true, stdio: ['ignore', fd, fd], env })
  closeSync(fd)
  child.on('error', () => {})
  child.unref()
  logEvent('window.restart', { reason: `self-heal: ${why}`, pid, to: child.pid, branch: 'dev', by: 'keep-dev' })
  return child.pid
}

function alert(root, sig, why) {
  const body = `For Harness: the dev preview under Owner's window can't heal itself: ${why}. keep-dev restarts it on a missing or switched dependencies folder or an import-failure overlay, and has stopped retrying. Look at ~/Library/Logs/Neurath/branch-preview.log and ~/.neurath/window-overlay.json on the Mac, fix the cause, then call preview.restart.`
  const id = `preview-heal-${createHash('sha1').update(sig).digest('hex').slice(0, 12)}`
  const n = spawn(process.execPath, [join(root, 'scripts', 'neurath-notify.mjs'), '--from', 'keep-dev', '--id', id, '--title', 'The window’s dev preview is broken and self-heal could not fix it', '--body', body], { stdio: 'ignore', detached: true })
  n.on('error', () => {})
  n.unref()
  logEvent('window.heal-alert', { why })
}

const memoryFile = () => join(homedir(), '.neurath', 'preview-heal.json')

export function healPreview(root, log = console.log) {
  const memory = readJson(memoryFile())
  const plan = healPlan(healState(root, memory))
  if (JSON.stringify(plan.memory) !== JSON.stringify(memory)) {
    try {
      writeFileSync(memoryFile(), JSON.stringify(plan.memory) + '\n')
    } catch {}
  }
  if (plan.do === 'restart') {
    const pid = plan.memory.restarts.at(-1).from
    const to = restart(root, pid, plan.why)
    log(`self-heal: restarting the dev preview ${pid} (successor ${to}): ${plan.why}`)
  } else if (plan.do === 'alert') {
    log(`self-heal: alerting Harness: ${plan.why}`)
    alert(root, plan.sig, plan.why)
  }
  return plan
}
