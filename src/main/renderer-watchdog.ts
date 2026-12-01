import { app, BrowserWindow, dialog } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { logEvent } from '../backend/events'
import { watchFile } from './watch-file'
import { FREEZE_GUARD_KEY } from '../shared/loop-guard'
import {
  AUTO_DIALOG_GAP_MS,
  CPU_SAMPLES,
  ROLLBACK_BRANCH,
  UNRESPONSIVE_GRACE_MS,
  advanced,
  cpuStreak,
  dialogChoices,
  dialogDetail,
  overMemory,
  parsedRequest,
  reset,
  tripsKept,
  type Health,
  type HealthFile,
  type RecoverAction
} from '../shared/window-health'

const exec = promisify(execFile)
const git = async (cwd: string, ...args: string[]) => (await exec('git', ['-C', cwd, ...args], { timeout: 30_000 })).stdout.trim()

const SAMPLE_MS = 15_000
const HEALTH_MS = 60_000
const CANCEL_QUIET_MS = 15 * 60_000

export interface RecoveryHooks {
  repo: string
  running: () => { root: string | null; branch: string | null }
  canRollback: () => boolean
  rollback: (dir: string) => Promise<unknown>
  backToDev: () => Promise<unknown>
  floats: () => BrowserWindow[]
}

const dir = join(homedir(), '.neurath')
const healthPath = join(dir, 'window-health.json')
const rollbackDir = join(dir, 'last-good')
const hung = new WeakSet<Electron.WebContents>()
const crashing = new WeakSet<Electron.WebContents>()

function readHealth(): HealthFile {
  try {
    return JSON.parse(readFileSync(healthPath, 'utf8')) as HealthFile
  } catch {
    return { lastGood: null, running: { commit: null, since: 0, branch: null, root: null }, trips: [], updated: 0 }
  }
}

function writeHealth(h: HealthFile): void {
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(healthPath, JSON.stringify(h, null, 2) + '\n')
  } catch {}
}

export function unstick(w: BrowserWindow): void {
  if (w.isDestroyed() || !hung.has(w.webContents)) return
  crashing.add(w.webContents)
  hung.delete(w.webContents)
  w.webContents.forcefullyCrashRenderer()
}

let opener: ((reason: string, auto: boolean) => void) | null = null
export const openRecoveryDialog = (reason: string): void => {
  if (opener) return opener(reason, false)
  void dialog.showMessageBox({ type: 'info', message: 'Recovery isn’t running in this window', detail: 'This app instance runs without the recovery watcher (hidden or demo mode). View › Reload reloads it.', buttons: ['OK'] })
}

export function installRecovery(win: BrowserWindow, hooks: RecoveryHooks): void {
  const startedAt = Date.now()
  let health: Health = { commit: null, since: startedAt }
  let unhealthy = false
  let cpu = 0
  let open = false
  let lastAuto = 0
  let quietUntil = 0
  let hungTimer: NodeJS.Timeout | undefined
  let guardOn = false
  const readGuard = async () => {
    if (!live() || hung.has(win.webContents)) return
    const asked = win.webContents.executeJavaScript(`localStorage.getItem(${JSON.stringify(`neurath.${FREEZE_GUARD_KEY}`)}) === 'true'`, true).then((v) => v === true)
    guardOn = await Promise.race([asked, new Promise<boolean>((r) => setTimeout(() => r(guardOn), 2_000))]).catch(() => guardOn)
  }
  win.webContents.on('did-finish-load', () => void readGuard())

  const live = () => !win.isDestroyed()
  const runningCommit = async (): Promise<{ commit: string | null; subject: string }> => {
    const root = hooks.running().root
    if (!root) return { commit: null, subject: '' }
    try {
      const [commit, subject] = (await git(root, 'log', '-1', '--format=%H%x00%s')).split('\0')
      return { commit, subject }
    } catch {
      return { commit: null, subject: '' }
    }
  }
  const trouble = (reason: string, detail: string) => {
    unhealthy = true
    health = reset(health, Date.now())
    const h = readHealth()
    writeHealth({ ...h, trips: tripsKept(h.trips ?? [], { at: Date.now(), reason, detail }), updated: Date.now() })
    logEvent('window.trouble', { reason, detail })
  }

  const run = async (action: Exclude<RecoverAction, 'dialog'>, by: string): Promise<void> => {
    logEvent('window.recover', { action, by })
    if (!live()) return
    if (action === 'reload') {
      for (const w of [win, ...hooks.floats()]) {
        if (w.isDestroyed()) continue
        unstick(w)
        w.webContents.reloadIgnoringCache()
      }
      return
    }
    if (action === 'safe') {
      for (const f of hooks.floats()) if (!f.isDestroyed()) f.destroy()
      unstick(win)
      const u = new URL(win.webContents.getURL() || 'http://localhost/')
      u.hash = ''
      u.search = '?safe=1'
      await win.loadURL(u.toString())
      return
    }
    if (action === 'dev') return void (await hooks.backToDev())
    const good = readHealth().lastGood
    if (!good) throw new Error('There is no last good build yet: one is recorded once the window has run a dev commit for 10 minutes without trouble.')
    if (!hooks.canRollback()) throw new Error('Roll back needs the window to run from the dev preview.')
    await git(hooks.repo, 'worktree', 'prune')
    if (existsSync(join(rollbackDir, '.git'))) await git(rollbackDir, 'checkout', '-f', '-B', ROLLBACK_BRANCH, good.commit)
    else await git(hooks.repo, 'worktree', 'add', '-f', '-B', ROLLBACK_BRANCH, rollbackDir, good.commit)
    await hooks.rollback(rollbackDir)
  }

  const failed = (action: string, e: Error) => {
    logEvent('window.recover-failed', { action, error: e.message })
    void dialog.showMessageBox({ type: 'error', message: `${action === 'rollback' ? 'Roll back' : action === 'dev' ? 'Back to dev' : 'Reload'} didn’t work`, detail: `${e.message}\n\nView › Recover Window… opens the choices again.`, buttons: ['OK'] })
  }

  const show = async (reason: string, auto: boolean) => {
    const now = Date.now()
    if (open || !live()) return
    if (auto && !guardOn) return
    if (auto && (now - lastAuto < AUTO_DIALOG_GAP_MS || now < quietUntil)) return
    if (auto) lastAuto = now
    open = true
    try {
      const h = readHealth()
      const { commit } = await runningCommit()
      const o = { lastGood: h.lastGood, running: commit, onRollback: hooks.running().branch === ROLLBACK_BRANCH, canRollback: hooks.canRollback(), now }
      const choices = dialogChoices(o)
      const cancelId = choices.findIndex((c) => c.action === 'cancel')
      const { response } = await dialog.showMessageBox({
        type: auto ? 'warning' : 'question',
        title: 'Recover Neurath',
        message: auto ? 'The Neurath window looks stuck' : 'Recover the Neurath window',
        detail: dialogDetail({ ...o, reason }),
        buttons: choices.map((c) => c.label),
        defaultId: 0,
        cancelId,
        noLink: true
      })
      const pick = choices[response]?.action ?? 'cancel'
      logEvent('window.recover-dialog', { reason: reason.slice(0, 200), auto, pick })
      if (pick === 'cancel') {
        if (auto) quietUntil = Date.now() + CANCEL_QUIET_MS
        return
      }
      await run(pick, 'dialog').catch((e: Error) => failed(pick, e))
    } finally {
      open = false
    }
  }
  opener = (reason, auto) => void show(reason, auto)

  const wc = win.webContents
  win.on('unresponsive', () => {
    hung.add(wc)
    trouble('unresponsive', 'the window stopped answering')
    clearTimeout(hungTimer)
    hungTimer = setTimeout(() => hung.has(wc) && void show('The window stopped answering (it has been unresponsive for a while).', true), UNRESPONSIVE_GRACE_MS)
  })
  win.on('responsive', () => {
    hung.delete(wc)
    clearTimeout(hungTimer)
  })
  wc.on('render-process-gone', (_e, d) => {
    hung.delete(wc)
    if (crashing.has(wc)) return void crashing.delete(wc)
    if (d.reason === 'clean-exit') return
    trouble('gone', d.reason)
    void show(`The window’s renderer ${d.reason === 'oom' ? 'ran out of memory' : `ended (${d.reason})`}.`, true)
  })
  wc.on('did-start-loading', () => {
    cpu = 0
  })

  const sample = setInterval(() => {
    if (!live()) return clearInterval(sample)
    const pid = wc.getOSProcessId()
    const m = app.getAppMetrics().find((p) => p.pid === pid)
    if (!m) return
    const mb = Math.round(m.memory.workingSetSize / 1024)
    cpu = cpuStreak(cpu, m.cpu.percentCPUUsage)
    if (overMemory(mb)) {
      trouble('memory', `${mb} MB`)
      void show(`The window uses ${(mb / 1024).toFixed(1)} GB of memory, far more than it normally needs.`, true)
    } else if (cpu >= CPU_SAMPLES) {
      trouble('cpu', `${Math.round(m.cpu.percentCPUUsage)}% for ${Math.round((cpu * SAMPLE_MS) / 1000)} s`)
      cpu = 0
      void show(`The window has kept a CPU core busy for over ${Math.round((CPU_SAMPLES * SAMPLE_MS) / 1000)} seconds.`, true)
    }
  }, SAMPLE_MS)

  const tick = async () => {
    if (!live()) return clearInterval(healthTimer)
    await readGuard()
    const now = Date.now()
    const { commit, subject } = await runningCommit()
    const step = advanced(health, { now, commit, healthy: !unhealthy && !hung.has(wc) })
    unhealthy = false
    health = step.health
    const h = readHealth()
    const r = hooks.running()
    const lastGood = step.good && r.root ? { commit: step.good, subject, at: now, root: r.root } : h.lastGood
    writeHealth({ lastGood, running: { commit, since: health.since, branch: r.branch, root: r.root }, trips: h.trips ?? [], updated: now })
  }
  const healthTimer = setInterval(() => void tick(), HEALTH_MS)

  const unwatch = watchFile(join(dir, 'recover-now.json'), (text) => {
    const r = parsedRequest(text, startedAt, Date.now())
    if (!r) return
    if (r.by === 'guard') trouble('loop', r.reason)
    if (r.action === 'dialog') return void show(r.reason || 'Asked for from app_call (window.recover).', r.by === 'guard')
    void run(r.action, r.by).catch((e: Error) => failed(r.action, e))
  })
  win.on('closed', () => {
    unwatch()
    clearInterval(sample)
    clearInterval(healthTimer)
    clearTimeout(hungTimer)
  })
}
