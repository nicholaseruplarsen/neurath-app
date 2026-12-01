const electron = require('electron')
const { app, BrowserWindow, dialog, protocol, ipcMain, session, nativeTheme, shell, clipboard } = electron
const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const { createAdapter } = require('./adapter.cjs')
const { createWorkspace } = require('./workspace.cjs')
const { createNative } = require('./native.cjs')
const {createNativeComputer}=require('./native-computer.cjs'),{createComputerBridge}=require('./native-computer-bridge.cjs')
if(process.argv.includes('--claude-reference-user-launch')){process.env.HARNESS_DEMO='1';process.env.CLAUDE_REFERENCE_VISIBLE='1'}
if (process.env.HARNESS_DEMO !== '1') throw new Error('The reference requires HARNESS_DEMO=1; its services are demo adapters.')
const root = __dirname, persistent = process.env.CLAUDE_REFERENCE_VISIBLE === '1', profile = persistent ? process.env.CLAUDE_REPLICA_USER_DATA_DIR||path.join(root, 'replica-profile') : fs.mkdtempSync(path.join(os.tmpdir(), 'claude-reference-'))
fs.mkdirSync(profile, { recursive: true })
app.setPath('userData', profile)
app.setName(process.env.CLAUDE_REPLICA_APP_NAME||'Claude Reference')
const releaseRuntime=persistent?require('./runtime-lock.cjs').acquireRuntime(root):()=>{}
process.once('exit',releaseRuntime)
const reference = JSON.parse(fs.readFileSync(path.join(root, 'reference.json'), 'utf8'))
const dataset = fs.existsSync(path.join(root, 'dataset.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'dataset.json'), 'utf8')) : undefined
const subscriptions = new Map(),previewWindows=new Map()
let mainWindow=null,quitting=false
if(persistent&&!app.requestSingleInstanceLock()){app.quit();process.exit(0)}
app.on('second-instance',()=>{if(mainWindow&&!mainWindow.isDestroyed()){mainWindow.restore();mainWindow.show();mainWindow.focus()}})
function emit(frame){
 if(frame.suffix==='Reference_$_sourceUpdated')for(const window of BrowserWindow.getAllWindows())if(!window.isDestroyed())window.webContents.send('reference:sourceUpdated',frame.args[0])
 for(const [contents,channels]of subscriptions)if(!contents.isDestroyed())for(const channel of channels)if(channel===frame.channel||channel.endsWith(frame.suffix))contents.send(channel,...frame.args)
}
const folder = path.join(root, 'workspace'); fs.mkdirSync(folder, { recursive: true })
const workspace = createWorkspace({ referenceRoot:root,dataset, buildProps: reference.buildProps, stateFile: persistent ? path.join(root, 'workspace-state.json') : path.join(profile, 'workspace-state.json'), backend: process.env.REFERENCE_BACKEND === 'offline' ? undefined : 'claude-code', folder, emit: frame => {
  if(frame.suffix==='Reference_$_openExternal'&&/^https?:/.test(frame.args[0]))shell.openExternal(frame.args[0])
  if(frame.suffix==='reference_$_openSecondary'&&app.isReady()){const intent=frame.args[0],preview=new BrowserWindow({show:persistent,width:900,height:750,title:'Claude · Preview',webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});previewWindows.set(intent.id,preview);preview.webContents.setWindowOpenHandler(({url})=>{if(/^https?:/.test(url))shell.openExternal(url);return {action:'deny'}});preview.loadURL('app://localhost'+intent.url);preview.on('closed',()=>previewWindows.delete(intent.id))}
  if(frame.suffix==='reference_$_closePreview')for(const preview of previewWindows.values())preview.close()
  emit(frame)
}})
const sync=persistent&&process.env.CLAUDE_REFERENCE_AUTO_SYNC!=='0'?require('./auto-sync.cjs').createAutoSync({output:root,excludeSessionIds:()=>workspace.dataset.sessions.map(row=>row.executionSessionId).filter(Boolean),onDataset:next=>workspace.refreshImported(next),onError:error=>log('errors','Auto sync: '+error.message)}):undefined
const assets=persistent&&process.env.CLAUDE_REFERENCE_AUTO_SYNC!=='0'?require('./auto-assets.cjs').createAssetSync({root,onUpdate:update=>{if(update.type==='frontend-updated'){Object.assign(reference,JSON.parse(fs.readFileSync(path.join(root,'reference.json'),'utf8')));emit({suffix:'Reference_$_sourceUpdated',args:[{kind:'frontend-update',revision:update.revision,entry:update.entry}]})}},onError:error=>log('errors','Asset sync: '+error.message)}):undefined
const adapter = createAdapter({ root,buildProps: reference.buildProps, dataset: workspace.dataset })
const nativeStateFile=path.join(profile,'native-state.json'),nativeState=fs.existsSync(nativeStateFile)?JSON.parse(fs.readFileSync(nativeStateFile,'utf8')):{}
const persistNative=()=>{const temporary=nativeStateFile+'.tmp';fs.writeFileSync(temporary,JSON.stringify(nativeState,null,2),{mode:0o600});fs.renameSync(temporary,nativeStateFile)}
const computer=persistent&&process.platform==='darwin'?createNativeComputer({root,permissions:()=>native.ipc('native_$_ComputerUseTcc_$_getState').value}):undefined,computerBridge=computer?createComputerBridge({computer,root}):undefined
const native=createNative({electron,workspace,root,reference,state:nativeState,persist:persistNative,emit,computer,computerBridge,onError:error=>log('errors',error.message),getWindow:()=>{if((!mainWindow||mainWindow.isDestroyed())&&app.isReady()&&!quitting)createMainWindow();return mainWindow},createSecondaryWindow:(kind,options)=>createDocumentWindow(kind,options),...(process.platform==='darwin'&&persistent?{getNotifications:()=>require(path.join(root,'vendor','desktop','node_modules','@ant','claude-swift','js','index.js')).notifications}:{})})
ipcMain.on('reference:subscribe', (event, channel) => {
  if (!subscriptions.has(event.sender)) { subscriptions.set(event.sender, new Set()); event.sender.once('destroyed', () => subscriptions.delete(event.sender)) }
  subscriptions.get(event.sender).add(channel)
})
ipcMain.on('reference:sync', (event, channel, ...args) => {
  try { const desktop=native.ipc(channel,args,{window:BrowserWindow.fromWebContents(event.sender)}),result=desktop.handled?desktop.value:workspace.ipc(channel, args, adapter); event.returnValue = result?.then ? {error: 'This operation is asynchronous'} : {result} } catch (error) { event.returnValue = {error: error.message} }
})
nativeTheme.themeSource = workspace.dataset?.preferences?.userThemeMode || 'light'
const secondary = {
  about: { document: 'about_window/about.html', preload: 'aboutWindow.js', width: 320, height: 388 },
  quick: { document: 'quick_window/quick-window.html', preload: 'quickWindow.js', width: 606, height: 470 },
  find: { document: 'find_in_page/find-in-page.html', preload: 'findInPage.js', width: 480, height: 100 },
  buddy: { document: 'buddy_window/buddy.html', preload: 'buddy.js', width: 720, height: 600 },
  consent: { document: 'local_exec_consent/localExecConsent.html?kind=connect&connectorName=Local%20template', preload: 'localExecConsent.js', width: 640, height: 480 }
}
const surface = secondary[process.env.REFERENCE_WINDOW]
if (process.env.REFERENCE_WINDOW && !surface) throw new Error('Unknown secondary window: ' + process.env.REFERENCE_WINDOW)
const observations = { api: [], ipc: [], blocked: [], missing: [], errors: [] }
const log = (kind, value) => { observations[kind].push(value); if (process.env.REFERENCE_DEBUG === '1') console.log(kind, JSON.stringify(value)) }
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' }
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])
ipcMain.handle('reference:invoke', (_event, channel, ...args) => {
  log('ipc', channel)
  if(channel.endsWith('LocalAgentModeSessions_$_browseAndAddTrustedFolder')||channel.endsWith('LocalAgentModeSessions_$_browseAndGrantRemoteSessionFolder'))return dialog.showOpenDialog(BrowserWindow.fromWebContents(_event.sender),{properties:['openDirectory']}).then(async result=>{const grant=channel.endsWith('browseAndGrantRemoteSessionFolder');if(result.canceled)return grant?{ok:false,error:'Folder selection cancelled'}:'cancelled';const selected=result.filePaths[0];const value=await workspace.ipc(channel.replace(grant?'browseAndGrantRemoteSessionFolder':'browseAndAddTrustedFolder',grant?'addFolderToSession':'addTrustedFolder'),grant?[args[0],selected]:[selected]);return grant?value:'added'})
  const service=channel.split('_$_').at(-2),method=channel.split('_$_').at(-1)
  if(service==='AppPreferences'&&method==='setPreference'&&args[0]==='userThemeMode')nativeTheme.themeSource=args[1]
  try {const desktop=native.ipc(channel,args,{window:BrowserWindow.fromWebContents(_event.sender)});return desktop.handled?desktop.value:workspace.ipc(channel, args, adapter) } catch (error) { log('errors', error.message); throw error }
})
ipcMain.handle('reference:observations', () => observations)
ipcMain.handle('reference:refreshState',()=>({busy:workspace.dataset.sessions.some(row=>row.isRunning||row.turnRunning)}))
ipcMain.handle('reference:syncStatus',()=>({state:sync?.getStatus()||{enabled:false},assets:assets?.getStatus()||{enabled:false}}))
function configureWindow(window){
 window.webContents.setWindowOpenHandler(({url})=>{if(/^https?:/.test(url))shell.openExternal(url);return {action:'deny'}})
 window.webContents.setUserAgent(window.webContents.getUserAgent()+' Claude/'+reference.appVersion)
 window.webContents.on('will-navigate',(event,target)=>{if(!target.startsWith('app://localhost/')){event.preventDefault();if(/^https?:/.test(target))shell.openExternal(target)}})
 window.webContents.on('console-message',(_event,details)=>{if(details.level==='error')log('errors',details.message)})
 return window
}
function webPreferences(preload){return {contextIsolation:true,sandbox:false,nodeIntegration:false,preload:path.join(root,'preload.cjs'),additionalArguments:['--reference-preload='+preload,'--desktop-managed-config='+JSON.stringify({deploymentMode:'1p',disableEssentialTelemetry:true,disableNonessentialTelemetry:true})]}}
function createDocumentWindow(kind,options={}){
 const definition=secondary[kind];if(!definition)throw Error('Unknown secondary window: '+kind)
 const window=configureWindow(new BrowserWindow({show:false,width:definition.width,height:definition.height,title:'Claude Reference',...options,webPreferences:webPreferences(definition.preload)}))
 window.loadURL('app://localhost/desktop/.vite/renderer/'+definition.document).then(()=>{if(persistent&&process.env.HARNESS_HIDDEN!=='1')window.show()}).catch(error=>log('errors',error.message))
 return window
}
function createMainWindow(){
 if(mainWindow&&!mainWindow.isDestroyed())return mainWindow
 const window=configureWindow(new BrowserWindow({show:false,useContentSize:true,width:1440,height:900,title:'Claude Reference',...(process.platform==='darwin'?{titleBarStyle:'hiddenInset',trafficLightPosition:{x:17,y:17}}:{}),webPreferences:webPreferences('mainView.js')}))
 mainWindow=window;native.attachWindow(window);window.once('closed',()=>{if(mainWindow===window)mainWindow=null})
 window.loadURL('app://localhost'+(process.env.REFERENCE_ROUTE||workspace.dataset?.defaultRoute||'/new')).then(()=>{if(persistent&&process.env.HARNESS_HIDDEN!=='1')window.show()}).catch(error=>log('errors',error.message))
 return window
}
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const allowed = /^(app:\/\/(?:localhost|renderer)\/|file:|data:|blob:|devtools:)/.test(details.url)
    if (!allowed) { const url = new URL(details.url); log('blocked', { origin: url.origin, path: url.pathname }) }
    callback({ cancel: !allowed })
  })
  protocol.handle('app', async request => {
    const url = new URL(request.url)
    if(url.hostname==='renderer'&&(url.pathname.startsWith('/__reference/artifact-renderer')||url.pathname==='/'&&url.searchParams.get('parentOrigin')==='app://localhost'))return new Response(require('./secondary.cjs').artifactRenderer(),{headers:{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src blob:; img-src data: blob:; connect-src 'none'; sandbox allow-scripts allow-same-origin"}})
    if (url.hostname !== 'localhost') return new Response(null, { status: 403 })
    if (/^\/(?:edge-)?api\//.test(url.pathname) || url.pathname.startsWith('/v1/')) {
      log('api', { method: request.method, path: url.pathname })
      let body={}
      if(!['GET','HEAD'].includes(request.method)){if(request.headers.get('Content-Type')?.startsWith('multipart/form-data')){for(const [key,value]of await request.formData()){if(typeof value==='string')body[key]=value;else{body.file_name=value.name;body.file_type=value.type;body.base64=Buffer.from(await value.arrayBuffer()).toString('base64')}}}else body=await request.json()}
      const result = await workspace.api(url.pathname, request.method, body, adapter, url.searchParams)
      if (result.stream) return new Response(result.stream, { status: result.status, headers: { 'Content-Type': 'text/event-stream' } })
      return result.status === 204 ? new Response(null, { status: 204 }) : Response.json(result.body, { status: result.status })
    }
    if(url.pathname.startsWith('/__reference/secondary/')){const preview=workspace.secondary.serve(url.pathname.split('/').at(-1));return new Response(preview.body,{status:preview.status,headers:preview.headers})}
    const desktop = url.pathname.startsWith('/desktop/')
    const base = path.join(root, 'vendor', desktop ? 'desktop' : 'frontend')
    const requested = desktop ? url.pathname.slice('/desktop'.length) : url.pathname
    let file = path.resolve(base, '.' + decodeURIComponent(requested))
    if (!file.startsWith(base + path.sep)) return new Response(null, { status: 403 })
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      if (path.extname(file)) { log('missing', url.pathname); return new Response('Missing reference asset', { status: 404 }) }
      file = path.join(root, 'index.html')
    }
    let bytes = fs.readFileSync(file)
    if (file === path.join(root, 'index.html') && workspace.dataset) {
      const values = { 'LSS-userThemeMode': JSON.stringify(workspace.dataset.preferences?.userThemeMode || 'light'), ...(workspace.dataset.layout && { 'dframe-store': JSON.stringify(workspace.dataset.layout) }) }
      const bootstrap = JSON.stringify(values).replaceAll('<', '\\u003c')
      bytes = Buffer.from(bytes.toString().replace('<script type="module"', `<script>if(!localStorage.getItem('reference-seeded')){for(const [key,value] of Object.entries(${bootstrap}))localStorage.setItem(key,value);localStorage.setItem('reference-seeded','1')}${require('./sidebar-state.cjs').sidebarBootstrapSource(workspace.dataset.sidebarImport)}${require('./live-sync-client.cjs').liveSyncClientSource()}</script><script type="module"`))
    }
    if (['.js', '.css', '.html'].includes(path.extname(file))) bytes = Buffer.from(bytes.toString().replaceAll('https://assets-proxy.anthropic.com/claude-ai/v2/', 'app://localhost/').replace('userContentRendererUrl:"https://www.claudeusercontent.com"','userContentRendererUrl:"app://renderer"'))
    if(path.extname(file)==='.js'&&!desktop)bytes=Buffer.from(require('./renderer-state.cjs').instrumentRendererModule(bytes.toString()))
    return new Response(bytes, { headers: { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' } })
  })
  sync?.start();assets?.start()
  if(surface){mainWindow=createDocumentWindow(process.env.REFERENCE_WINDOW);native.attachWindow(mainWindow)}else createMainWindow()
  try{await native.initialize()}catch(error){log('errors',error.message)}
})
app.on('activate',()=>{if(app.isReady()&&!quitting){const window=createMainWindow();if(persistent)window.show()}})
app.on('before-quit',event=>{if(!quitting){quitting=true;event.preventDefault();Promise.resolve(sync?.stop()).finally(()=>{assets?.stop();app.quit()})}})
app.on('window-all-closed',()=>{if(!persistent||process.platform!=='darwin'&&!native.hasTray())app.quit()})
app.on('will-quit', () => { sync?.stop();assets?.stop();native.dispose();releaseRuntime();workspace.dispose(); if (!persistent) try { fs.rmSync(profile, { recursive: true, force: true }) } catch {} })
