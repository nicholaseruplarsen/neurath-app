const { ipcRenderer, contextBridge } = require('electron')
const invoke = ipcRenderer.invoke.bind(ipcRenderer), on = ipcRenderer.on.bind(ipcRenderer), send = ipcRenderer.send.bind(ipcRenderer), sync = ipcRenderer.sendSync.bind(ipcRenderer)
ipcRenderer.on = (channel, callback) => { send('reference:subscribe', channel); return on(channel, callback) }
ipcRenderer.invoke = (channel, ...args) => invoke('reference:invoke', channel, ...args)
ipcRenderer.sendSync = (channel, ...args) => sync('reference:sync', channel, ...args)
const original = process.argv.find(argument => argument.startsWith('--reference-preload='))?.slice('--reference-preload='.length) || 'mainView.js'
if (!['mainView.js', 'aboutWindow.js', 'quickWindow.js', 'findInPage.js', 'buddy.js', 'localExecConsent.js'].includes(original)) throw new Error('Unexpected preload')
require('./vendor/desktop/.vite/build/' + original)
contextBridge.exposeInMainWorld('claudeReference', { observations: () => invoke('reference:observations'),refreshState:()=>invoke('reference:refreshState'),syncStatus:()=>invoke('reference:syncStatus'),onSourceUpdate:callback=>{const handler=(_event,value)=>callback(value);on('reference:sourceUpdated',handler);return ()=>ipcRenderer.removeListener('reference:sourceUpdated',handler)} })
