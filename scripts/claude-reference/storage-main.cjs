const { app, BrowserWindow, protocol } = require('electron')
if (!process.env.REFERENCE_STORAGE_PROFILE) throw new Error('Missing temporary storage profile')
app.setPath('userData', process.env.REFERENCE_STORAGE_PROFILE)
app.whenReady().then(() => {
  protocol.handle('https', () => new Response('<!doctype html><body>Local UI preference snapshot</body>', { headers: { 'Content-Type': 'text/html' } }))
  new BrowserWindow({ show: false }).loadURL('https://claude.ai')
})
app.on('window-all-closed', () => app.quit())
