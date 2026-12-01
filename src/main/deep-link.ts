import { app, BrowserWindow } from 'electron'
import { resolve } from 'node:path'

export const SCHEME = process.env.NEURATH_SCHEME || 'neurath'

export function installDeepLinks(hidden: boolean): void {
  if (hidden) return
  if (process.defaultApp && process.argv[1]) app.setAsDefaultProtocolClient(SCHEME, process.execPath, [resolve(process.argv[1])])
  else app.setAsDefaultProtocolClient(SCHEME)
  let waiting: string[] = []
  const deliver = (url: string) => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win || win.webContents.isLoading()) return void waiting.push(url)
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    void win.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent('neurath:open-url', { detail: ${JSON.stringify(url)} }))`, true).catch(() => {})
  }
  app.on('open-url', (e, url) => {
    e.preventDefault()
    if (url.startsWith(`${SCHEME}://`)) deliver(url)
  })
  app.on('browser-window-created', (_e, win) =>
    win.webContents.on('did-finish-load', () => {
      const queued = waiting
      waiting = []
      queued.forEach(deliver)
    })
  )
}
