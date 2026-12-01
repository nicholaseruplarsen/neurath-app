import { app, BrowserWindow, ipcMain, nativeTheme, screen, shell } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

type Bounds = { x: number; y: number; width: number; height: number }

const wins = new Map<string, BrowserWindow>()
const boundsFile = () => join(app.getPath('userData'), 'float-windows.json')

function savedBounds(): Record<string, Bounds> {
  try {
    return JSON.parse(readFileSync(boundsFile(), 'utf8')) as Record<string, Bounds>
  } catch {
    return {}
  }
}

function saveBounds(id: string, b: Bounds): void {
  try {
    writeFileSync(boundsFile(), JSON.stringify({ ...savedBounds(), [id]: b }))
  } catch {
    return
  }
}

const onTopFile = () => join(app.getPath('userData'), 'float-on-top.json')

function savedOnTop(): Record<string, boolean> {
  try {
    return JSON.parse(readFileSync(onTopFile(), 'utf8')) as Record<string, boolean>
  } catch {
    return {}
  }
}

function applyOnTop(win: BrowserWindow, on: boolean): void {
  win.setAlwaysOnTop(on, 'floating')
  win.setVisibleOnAllWorkspaces(on, { visibleOnFullScreen: on, skipTransformProcessType: true })
}

function setOnTop(id: string, on?: boolean): boolean {
  const next = on ?? !savedOnTop()[id]
  try {
    writeFileSync(onTopFile(), JSON.stringify({ ...savedOnTop(), [id]: next }))
  } catch {
    void 0
  }
  const w = wins.get(id)
  if (w && !w.isDestroyed()) applyOnTop(w, next)
  return next
}

const onScreen = (b: Bounds): boolean => screen.getAllDisplays().some((d) => b.x < d.workArea.x + d.workArea.width - 40 && b.x + b.width > d.workArea.x + 40 && b.y >= d.workArea.y - 10 && b.y < d.workArea.y + d.workArea.height - 40)

function defaultBounds(slot: number): Bounds {
  const area = screen.getPrimaryDisplay().workArea
  const width = 440
  const height = 600
  return { width, height, x: area.x + area.width - width - 24 - slot * 28, y: area.y + area.height - height - 24 - slot * 28 }
}

export const isFloatWindow = (w: BrowserWindow): boolean => [...wins.values()].includes(w)

function broadcastClosed(id: string): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && !isFloatWindow(w)) w.webContents.send('float:closed', id)
}

const wanted = new Map<string, boolean>()

function open(owner: BrowserWindow | null, id: string, title: string, slot: number, preload: string, show = true): boolean {
  wanted.set(id, show)
  const had = wins.get(id)
  if (had && !had.isDestroyed()) {
    if (show && !had.isVisible()) had.showInactive()
    return true
  }
  if (!owner) return false
  const base = owner.webContents.getURL().split('#')[0]
  const kept = savedBounds()[id]
  const win = new BrowserWindow({
    ...(kept && onScreen(kept) ? kept : defaultBounds(slot)),
    minWidth: 300,
    minHeight: 220,
    title,
    show: false,
    frame: false,
    alwaysOnTop: savedOnTop()[id] === true,
    fullscreenable: false,
    minimizable: true,
    ...(process.platform === 'darwin'
      ? { transparent: true, backgroundColor: '#00000000', vibrancy: 'under-window' as const, visualEffectState: 'active' as const, roundedCorners: true }
      : { backgroundColor: nativeTheme.shouldUseDarkColors ? '#141414' : '#fcfcfb' }),
    webPreferences: { preload, sandbox: false, contextIsolation: true }
  })
  wins.set(id, win)
  if (savedOnTop()[id]) applyOnTop(win, true)
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url.split('#')[0] !== base) e.preventDefault()
  })
  win.webContents.on('will-prevent-unload', (e) => e.preventDefault())
  const keep = () => !win.isDestroyed() && saveBounds(id, win.getBounds())
  win.on('moved', keep)
  win.on('resized', keep)
  win.on('closed', () => {
    if (wins.get(id) !== win) return
    wins.delete(id)
    broadcastClosed(id)
  })
  win.once('ready-to-show', () => wanted.get(id) && win.showInactive())
  void win.loadURL(`${base}#/float/${encodeURIComponent(id)}`)
  return true
}

function hide(id: string): void {
  wanted.set(id, false)
  const w = wins.get(id)
  if (w && !w.isDestroyed()) w.hide()
}

function destroy(id: string): void {
  const w = wins.get(id)
  wins.delete(id)
  wanted.delete(id)
  if (w && !w.isDestroyed()) w.close()
}

export function installFloatWindows(preload: string): void {
  ipcMain.handle('float:open', (e, id: string, title: string, slot: number) => {
    const sender = BrowserWindow.fromWebContents(e.sender)
    const owner = sender && !isFloatWindow(sender) ? sender : BrowserWindow.getAllWindows().find((w) => !isFloatWindow(w)) ?? null
    return open(owner, String(id), String(title || 'Floating chat'), Number(slot) || 1, preload)
  })
  ipcMain.handle('float:warm', (e, id: string, title: string, slot: number) => {
    const sender = BrowserWindow.fromWebContents(e.sender)
    const owner = sender && !isFloatWindow(sender) ? sender : null
    if (wins.get(String(id))?.isDestroyed() === false) {
      hide(String(id))
      return true
    }
    return open(owner, String(id), String(title || 'Floating chat'), Number(slot) || 1, preload, false)
  })
  ipcMain.handle('float:close', (_e, id: string) => hide(String(id)))
  ipcMain.handle('float:destroy', (_e, id: string) => destroy(String(id)))
  ipcMain.handle('float:minimize', (e) => BrowserWindow.fromWebContents(e.sender)?.minimize())
  ipcMain.handle('float:onTop', (_e, id: string, on?: boolean) => setOnTop(String(id), typeof on === 'boolean' ? on : undefined))
  ipcMain.handle('float:isOnTop', (_e, id: string) => savedOnTop()[String(id)] === true)
  ipcMain.handle('float:list', () => [...wins.keys()])
  let saveTimer: NodeJS.Timeout | undefined
  ipcMain.on('float:moveTo', (e, x: number, y: number) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const id = [...wins].find(([, w]) => w === win)?.[0]
    if (!win || !id || !Number.isFinite(x) || !Number.isFinite(y)) return
    const { width, height } = win.getBounds()
    win.setBounds({ x: Math.round(x), y: Math.round(y), width, height })
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => !win.isDestroyed() && saveBounds(id, win.getBounds()), 300)
  })
  ipcMain.handle('float:focusMain', () => {
    const main = BrowserWindow.getAllWindows().find((w) => !isFloatWindow(w))
    if (!main) return
    if (main.isMinimized()) main.restore()
    main.show()
    main.focus()
  })
}
