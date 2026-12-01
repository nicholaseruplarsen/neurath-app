import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, session, shell, utilityProcess } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { BackendStatus } from '../shared/backend'
import { installNativeTextInput } from './native-text'
import type { FollowState } from '../shared/follow'
import type { Preview } from '../shared/preview'
import { TERN_PARTITION } from '../shared/tern'
import { WINDOW_ORIGIN } from '../shared/window-origin'
import { LESSONS_MAC_URL, LESSONS_PARTITION, LESSONS_URL } from '../shared/lessons'
import { RUNLOG_PARTITION, RUNLOG_DEVBOX_URL, runlogTarget } from '../shared/runlog'
import { logEvent } from '../backend/events'
import { Backend } from './backend'
import { HotBackend } from './hot-backend'
import { unindexCaches } from './caches'
import { claimTicket, replaceOlderInstances } from './handoff'
import { registerIpc } from './ipc'
import { forgetInstance, recordInstance } from './instance'
import { installDeepLinks } from './deep-link'
import { autostartDeps, ensureRunlog } from './runlog-autostart'
import { profileWindow } from './window-profiler'
import { installFloatWindows, isFloatWindow } from './float-windows'
import { installRecovery, openRecoveryDialog, unstick } from './renderer-watchdog'
import { ROLLBACK_BRANCH } from '../shared/window-health'

const dev = Boolean(process.env.ELECTRON_RENDERER_URL)
const hidden = process.env.HARNESS_HIDDEN === '1'
const profiling = !hidden && process.env.HARNESS_DEMO !== '1' && process.env.HARNESS_WINDOW_PROFILER !== '0'
if (profiling) process.env.NEURATH_WINDOW_PROFILER = '1'
process.env.HARNESS_ELECTRON_BIN = process.execPath
// A second install beside another Neurath (a preview) gets its own name and profile.
if (process.env.NEURATH_APP_NAME) app.setName(process.env.NEURATH_APP_NAME)
if (process.env.NEURATH_USER_DATA) app.setPath('userData', process.env.NEURATH_USER_DATA)
if (hidden) {
  const kept = process.env.HARNESS_PROFILE_DIR
  const profile = kept || mkdtempSync(join(tmpdir(), 'neurath-profile-'))
  app.setPath('userData', profile)
  if (!kept) app.on('quit', () => rmSync(profile, { recursive: true, force: true }))
  app.dock?.hide()
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  const parent = process.ppid
  setInterval(() => {
    if (process.ppid !== parent) app.exit(0)
  }, 1000).unref()
}
if (!hidden && process.platform === 'darwin') unindexCaches(app.getPath('userData'), join(app.getPath('cache' as Parameters<typeof app.getPath>[0]), 'Neurath.noindex'))
if (process.env.HARNESS_DEMO !== '1') installDeepLinks(hidden)
const handoffOn = dev || process.env.HARNESS_DEV_HANDOFF === '1'
const ticket = handoffOn ? claimTicket(app.getPath('userData')) : null
let backendEntry = join(__dirname, 'backend.js')
let status: BackendStatus = 'restarting'

const backend = new HotBackend(Backend, (Supervisor) =>
  new Supervisor(
    () => backendEntry,
    (s) => {
      status = s
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send('backend:status', s)
    },
    (entry, standby) =>
      utilityProcess.fork(entry, [], {
        serviceName: 'Neurath backend',
        stdio: 'inherit',
        execArgv: ['--max-old-space-size=1536'],
        ...(standby ? { env: { ...process.env, HARNESS_BACKEND_STANDBY: '1' } } : {})
      })
  )
)
const followSupervisor = () => backend.follow(join(dirname(backendEntry), 'supervisor.js'))

let preview: Preview | null = null
let previewFile = ''
let devRootShown: string | null = null
let rollbackTo: ((dir: string) => Promise<unknown>) | null = null
let backToDev: (() => Promise<unknown>) | null = null
let follow: FollowState = { state: 'off', reason: dev ? 'turned off by HARNESS_FOLLOW_MAIN=0' : 'this window was not started by npm run dev' }

const parentOf = (e: Electron.IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender)
const { tern } = registerIpc<Electron.IpcMainInvokeEvent>({
  handle: (channel, fn) => ipcMain.handle(channel, fn),
  backend,
  hidden,
  env: process.env,
  windowOf: (e) => {
    const w = parentOf(e)
    return w && isFloatWindow(w) ? 'float' : 'main'
  },
  saveDialog: async (e, opts) => {
    const win = parentOf(e)
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    return r.canceled || !r.filePath ? null : r.filePath
  },
  pickFolder: async (e) => {
    const win = parentOf(e)
    const opts: Electron.OpenDialogOptions = { properties: ['openDirectory'], buttonLabel: 'Open' }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return r.canceled ? null : (r.filePaths[0] ?? null)
  },
  openPath: (path) => shell.openPath(path),
  openUrl: (url) => shell.openExternal(url),
  trashItem: (path) => shell.trashItem(path),
  previewPdf,
  status: () => status,
  follow: () => follow,
  preview: () => preview,
  stopPreview: () => {
    if (previewFile) rmSync(previewFile, { force: true })
  },
  capture: async (e) => (await e.sender.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG()
})

function previewPdf(path: string, title: string): void {
  const w = new BrowserWindow({
    width: 900,
    height: 1000,
    title,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0E0E10' : '#FAF9F5',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, plugins: true, backgroundThrottling: !hidden }
  })
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', (e) => e.preventDefault())
  w.on('page-title-updated', (e) => e.preventDefault())
  if (hidden) {
    w.setOpacity(0.01)
    w.setIgnoreMouseEvents(true)
    w.setFocusable(false)
    w.setSkipTaskbar(true)
    w.once('ready-to-show', () => w.showInactive())
  } else {
    w.once('ready-to-show', () => w.show())
  }
  w.loadFile(path, { hash: 'pagemode=none&navpanes=0' })
}

function editMenu(win: BrowserWindow, params: Electron.ContextMenuParams): void {
  if (!params.isEditable) return
  const wc = win.webContents
  const items: Electron.MenuItemConstructorOptions[] = []
  if (params.misspelledWord) {
    for (const word of params.dictionarySuggestions.slice(0, 6)) items.push({ label: word, click: () => wc.replaceMisspelling(word) })
    if (!params.dictionarySuggestions.length) items.push({ label: 'No Guesses Found', enabled: false })
    items.push(
      { label: 'Learn Spelling', click: () => wc.session.addWordToSpellCheckerDictionary(params.misspelledWord) },
      { type: 'separator' }
    )
  }
  items.push({ role: 'cut', enabled: params.editFlags.canCut }, { role: 'copy', enabled: params.editFlags.canCopy }, { role: 'paste', enabled: params.editFlags.canPaste }, { type: 'separator' }, { role: 'selectAll' })
  Menu.buildFromTemplate(items).popup({ window: win })
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#141414' : '#fcfcfb',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 16 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      webviewTag: true,
      backgroundThrottling: !hidden
    }
  })

  if (hidden) {
    win.setOpacity(0.01)
    win.setIgnoreMouseEvents(true)
    win.setFocusable(false)
    win.setSkipTaskbar(true)
    win.once('ready-to-show', () => win.showInactive())
  } else {
    win.once('ready-to-show', () => win.show())
  }
  embedWebApps(win)
  if (profiling) profileWindow(win)

  win.webContents.on('will-prevent-unload', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('context-menu', (_e, params) => editMenu(win, params))
  let loads = 0
  win.webContents.on('did-finish-load', () => {
    if (loads++ && !hidden) logEvent('window.reload', { url: win.webContents.getURL().split('#')[0].replace(/\?.*$/, ''), loads })
  })
  win.webContents.on('will-navigate', (e, url) => {
    const own = win.webContents.getURL().split('#')[0]
    if (url.split('#')[0] !== own) e.preventDefault()
  })

  if (!hidden && process.env.HARNESS_DEMO !== '1')
    installRecovery(win, {
      repo: join(__dirname, '../..'),
      running: () => ({ root: preview?.root ?? devRootShown ?? (dev ? join(__dirname, '../..') : null), branch: preview?.branch ?? null }),
      canRollback: () => !!rollbackTo,
      rollback: (dir) => (rollbackTo ? rollbackTo(dir) : Promise.reject(new Error('Roll back needs the window to run from the dev preview.'))),
      backToDev: () => (backToDev ? backToDev() : Promise.reject(new Error('This window doesn’t run from the dev preview.'))),
      floats: () => BrowserWindow.getAllWindows().filter(isFloatWindow)
    })

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(previewFile ? `${WINDOW_ORIGIN}/` : process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(async () => {
  if (handoffOn) {
    const handoff = await replaceOlderInstances(app.getPath('userData'), ticket)
    if (handoff.role === 'superseded') {
      console.log(`[neurath] superseded by newer instance ${handoff.by}; exiting`)
      backend.stop()
      return app.exit(0)
    }
    for (const r of handoff.replaced) console.log(`[neurath] replaced earlier instance ${r.pid} (${r.ended})`)
  }
  if (dev) {
    const { watchBackend } = await import('./dev-backend')
    const rebuilt = (_entry: string, swap: string[] | null) => (swap ? backend.swap(swap) : backend.rebuilt())
    const own = await watchBackend(join(__dirname, '../..'), rebuilt)
    backendEntry = own.entry
    previewFile = process.env.HARNESS_PREVIEW_FILE || (hidden || process.env.HARNESS_DEMO === '1' ? '' : join(homedir(), '.neurath', 'preview.json'))
    if (previewFile) {
      const { forwardOrigin, watchPreview } = await import('./preview')
      const { devCheckout, devDownPage } = await import('./dev-down')
      const onDev = !process.env.HARNESS_PREVIEW_FILE && process.env.HARNESS_START_DEV !== '0'
      const devRoot = onDev ? devCheckout(join(__dirname, '../..')) : null
      let previewBackend: { entry: string; stop: () => Promise<void> } | null = null
      forwardOrigin(session.defaultSession.protocol, net.fetch, WINDOW_ORIGIN, process.env.ELECTRON_RENDERER_URL!, () => preview?.url ?? null, () =>
        onDev ? devDownPage(previewBackend ? `dev’s (${devRoot})` : `the app checkout’s, since dev’s ${devRoot ? 'didn’t build' : 'checkout is missing'}`) : null
      )
      let switches = Promise.resolve()
      const switchTo = async (p: Preview | null) => {
        const rolling = p?.branch === ROLLBACK_BRANCH || preview?.branch === ROLLBACK_BRANCH
        preview = p
        await previewBackend?.stop()
        previewBackend = null
        backendEntry = own.entry
        const root = (p?.branch === ROLLBACK_BRANCH ? null : p?.root) ?? devRoot
        if (root && root === join(__dirname, '../..')) {
          logEvent('window.backend', { backend: 'own', branch: p?.branch ?? 'dev', reason: 'the window runs from this checkout: its own backend' })
        } else if (root) {
          try {
            previewBackend = await watchBackend(root, rebuilt)
            backendEntry = previewBackend.entry
            logEvent('window.backend', p ? { backend: 'preview', branch: p.branch, reason: `previewing ${p.branch}` } : { backend: 'dev', branch: 'dev', reason: 'no preview owns the window: dev’s backend, and the window shows Retry' })
          } catch (e) {
            console.log(`[neurath] ${p ? `preview of ${p.branch}` : 'dev checkout'} keeps this checkout's backend: ${(e as Error).message}`)
            logEvent('window.fallback', { backend: 'own', branch: p?.branch ?? 'dev', reason: `the ${p?.branch ?? 'dev'} ${p ? 'preview’s' : 'checkout’s'} backend didn’t build: ${(e as Error).message}` })
          }
        } else logEvent('window.fallback', { backend: 'own', reason: onDev ? 'no preview owns the window and there is no dev checkout' : 'no preview owns the window' })
        console.log(p ? `[neurath] previewing ${p.branch} from ${p.root}` : onDev ? '[neurath] dev isn’t running: showing Retry' : '[neurath] showing this checkout again')
        backend.restart()
        followSupervisor()
        for (const w of BrowserWindow.getAllWindows()) {
          w.webContents.send('preview:state', p)
          if (rolling) {
            unstick(w)
            w.webContents.reloadIgnoringCache()
            continue
          }
          const own = p
            ? w.webContents.executeJavaScript(`window.__neurathReloadWhenIdle?.(${JSON.stringify(`preview:${p.branch}`)}) === true`).catch(() => false)
            : Promise.resolve(false)
          void own.then((later) => later || w.webContents.reloadIgnoringCache())
        }
      }
      watchPreview(previewFile, (p) => {
        switches = switches.then(() => switchTo(p)).catch((e) => console.log(`[neurath] preview switch failed: ${(e as Error).message}`))
      })
      if (!process.env.HARNESS_PREVIEW_FILE && process.env.HARNESS_START_DEV !== '0') {
        const { restartPreview, startDevPreview } = await import('../backend/branch-preview')
        const { keepDevPreview } = await import('./dev-keeper')
        const root = join(__dirname, '../..')
        keepDevPreview(previewFile, () => startDevPreview(root), { restart: (reason) => restartPreview(root, reason) })
        const { startRollbackPreview } = await import('../backend/branch-preview')
        devRootShown = devRoot
        rollbackTo = (dir) => startRollbackPreview(dir)
        backToDev = () => startDevPreview(root)
      }
    }
    if (process.env.HARNESS_FOLLOW_MAIN !== '0') {
      const { followMain } = await import('./follow-main')
      const following = followMain(join(__dirname, '../..'), (s) => {
        follow = s
        for (const w of BrowserWindow.getAllWindows()) w.webContents.send('follow:state', s)
      })
      const { watchFile } = await import('./watch-file')
      watchFile(join(homedir(), '.neurath', 'follow-now'), () => following.check())
    }
  }
  backend.start()
  if (dev) followSupervisor()
  authorizeRunlog()
  installMenu()
  if (!hidden && process.env.HARNESS_DEMO !== '1') {
    app.dock?.setIcon(join(__dirname, '../../build/icon.png'))
    recordInstance(join(__dirname, '../..'))
    app.on('will-quit', () => forgetInstance())
    ensureRunlog(runlog.url, autostartDeps()).then(
      (r) => console.log(`[neurath] runlog ${r}`),
      (e) => console.log(`[neurath] runlog not started: ${(e as Error).message}`)
    )
  }
  installNativeTextInput()
  installFloatWindows(join(__dirname, '../preload/index.js'))
  createWindow()
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().some((w) => !isFloatWindow(w))) createWindow()
  })
})

app.on('before-quit', () => {
  backend.stop()
  tern.stop()
})

let quitting = false
function quitPromptly(): void {
  if (quitting) return
  quitting = true
  for (const s of [session.defaultSession, session.fromPartition(RUNLOG_PARTITION), session.fromPartition(TERN_PARTITION)]) {
    try {
      s.flushStorageData()
    } catch {
    }
  }
  backend.stop()
  tern.stop()
  app.quit()
  setTimeout(() => app.exit(0), 1500 + slowQuitMs).unref()
}

const slowQuitMs = hidden ? Number(process.env.HARNESS_TEST_SLOW_QUIT_MS ?? 0) : 0
if (slowQuitMs) {
  let held = false
  app.on('will-quit', (e) => {
    if (held) return
    held = true
    e.preventDefault()
    setTimeout(() => app.exit(0), slowQuitMs)
  })
}
process.on('SIGTERM', quitPromptly)
process.on('SIGUSR2', () => {
  if (!app.isReady() || hidden) return
  const win = BrowserWindow.getAllWindows()[0]
  if (!win) return createWindow()
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  app.focus({ steal: true })
})

if (process.platform === 'darwin' && !process.env.HARNESS_RUNLOG_URL && !process.env.RUNLOG_URL && process.env.HARNESS_RUNLOG_LOCAL !== '1') {
  process.env.HARNESS_RUNLOG_URL = RUNLOG_DEVBOX_URL
  process.env.HARNESS_RUNLOG_AUTOSTART ??= '0'
}
const runlog = runlogTarget(process.env)
const runlogOrigin = new URL(runlog.url).origin

function authorizeRunlog(): void {
  const { token } = runlog
  if (!token) return
  session.fromPartition(RUNLOG_PARTITION).webRequest.onBeforeSendHeaders({ urls: [`${runlogOrigin}/*`] }, (details, done) => {
    done({ requestHeaders: { ...details.requestHeaders, Authorization: `Bearer ${token}` } })
  })
}

const lessonsOrigins = [process.env.HARNESS_LESSONS_URL || LESSONS_URL, LESSONS_MAC_URL].map((u) => new URL(u).origin)

function ternOrigin(): string | null {
  const s = tern.status()
  return s.state === 'live' ? s.origin : null
}

function embedWebApps(win: BrowserWindow): void {
  const rules = [
    { partition: RUNLOG_PARTITION, allowed: (url: string) => url.startsWith(`${runlogOrigin}/`) },
    { partition: LESSONS_PARTITION, allowed: (url: string) => lessonsOrigins.some((o) => url.startsWith(`${o}/`)) },
    {
      partition: TERN_PARTITION,
      allowed: (url: string) => {
        const origin = ternOrigin()
        return origin !== null && url.startsWith(`${origin}/`)
      }
    }
  ]
  const external = (url: string) => {
    if (/^https?:/.test(url) && !hidden) shell.openExternal(url)
  }
  win.webContents.on('will-attach-webview', (e, prefs, params) => {
    const rule = rules.find((r) => r.partition === params.partition)
    if (!rule || !rule.allowed(params.src)) return e.preventDefault()
    delete prefs.preload
    prefs.nodeIntegration = false
    prefs.contextIsolation = true
    prefs.sandbox = true
  })
  win.webContents.on('did-attach-webview', (_e, guest) => {
    const rule = rules.find((r) => guest.session === session.fromPartition(r.partition))
    if (!rule) return guest.close()
    guest.on('will-prevent-unload', (e) => e.preventDefault())
    guest.setWindowOpenHandler(({ url }) => {
      external(url)
      return { action: 'deny' }
    })
    guest.on('will-navigate', (e, url) => {
      if (rule.allowed(url)) return
      e.preventDefault()
      external(url)
    })
  })
}

async function closeFocused(): Promise<void> {
  const win = BrowserWindow.getFocusedWindow()
  if (!win) return
  const handled = await Promise.race([
    win.webContents.executeJavaScript(`!window.dispatchEvent(new CustomEvent('neurath:close', { cancelable: true }))`, true).catch(() => false),
    new Promise<false>((done) => setTimeout(() => done(false), 1000))
  ])
  if (handled !== true && !win.isDestroyed()) win.close()
}

function installMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin'
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => void BrowserWindow.getFocusedWindow()?.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent('neurath:settings'))`, true).catch(() => {}) },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const }
            ]
          }
        ]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'Close', accelerator: 'CmdOrCtrl+W', click: () => void closeFocused() },
        ...(process.platform === 'darwin' ? [] : [{ type: 'separator' as const }, { role: 'quit' as const }])
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Restart backend', accelerator: 'CmdOrCtrl+Shift+R', click: () => backend.restart() },
        { label: 'Harness Chat', accelerator: 'CmdOrCtrl+J', click: () => void BrowserWindow.getFocusedWindow()?.webContents.executeJavaScript(`window.dispatchEvent(new Event('neurath:harness-chat-key'))`, true).catch(() => {}) },
        { type: 'separator' },
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: (_i, w) => void (w instanceof BrowserWindow ? w : BrowserWindow.getFocusedWindow())?.webContents.executeJavaScript(`window.__neurathRestartNow ? (window.__neurathRestartNow(), true) : (location.reload(), true)`, true).catch(() => BrowserWindow.getFocusedWindow()?.webContents.reload()) },
        { label: 'Recover Window…', click: () => openRecoveryDialog('Opened from View › Recover Window….') },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'windowMenu' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
