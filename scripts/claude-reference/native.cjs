'use strict'
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')

// No Electron import or operating-system side effects until the host initializes us.
function createNative({electron,workspace={},root,reference={},getWindow=()=>null,emit=()=>{},persist=()=>{},state={},createSecondaryWindow,platform=process.platform,startupArguments,trayIconPath,onFrameReport=()=>{},getNotifications,computer,computerBridge,onError=()=>{}}={}){
 const prefs=state.nativePreferences??=( {} ),reports=new Map(),windows=new Map(),listeners=[]
 let tray,shortcut=null,initialized=false,menu
 const unavailable=feature=>{throw Error(`${feature} requires the standalone Electron application`)}
 const host=()=>electron||unavailable('Native desktop integration')
 const main=()=>{const w=getWindow();if(!w||w.isDestroyed?.())throw Error('The application window is unavailable');return w}
 const fire=(service,event,...args)=>emit({suffix:`${service}_$_${event}`,args})
 const save=()=>persist()
 const external=async url=>{const u=new URL(url);if(!['https:','http:','mailto:'].includes(u.protocol))throw Error('Unsupported external URL protocol');return host().shell.openExternal(u.href)}
 const loginOptions=()=>({path:host().app.getPath('exe'),args:startupArguments??(host().app.isPackaged?[]:[root,'--claude-reference-user-launch'])})
 function bind(target,event,fn){target.on(event,fn);listeners.push(()=>target.removeListener(event,fn))}
 function secondary(kind){host();if(windows.get(kind)&&!windows.get(kind).isDestroyed()){const w=windows.get(kind);w.show();w.focus();return w}if(!createSecondaryWindow)throw Error(`The ${kind} window has not been wired by the application host`);const w=createSecondaryWindow(kind,{about:{width:320,height:388,resizable:false,minimizable:false,maximizable:false,fullscreenable:false,titleBarStyle:'hiddenInset',skipTaskbar:true},quick:{width:606,height:470,titleBarStyle:'hidden',frame:false,transparent:true,backgroundColor:'#00000000',hasShadow:true,resizable:false,minimizable:false,maximizable:false,skipTaskbar:true,hiddenInMissionControl:true,type:'panel'},find:{width:480,height:100}}[kind]);if(kind==='quick'){w.setAlwaysOnTop?.(true,'pop-up-menu');w.setFullScreenable?.(false)}windows.set(kind,w);w.once('closed',()=>windows.delete(kind));return w}
 function showMain(){const w=main();if(w.isMinimized?.())w.restore();w.show();w.focus();return w}
 function setShortcut(value){const gs=host().globalShortcut;if(typeof value!=='string')throw Error('Shortcut must be a string');if(value===shortcut)return;if(value&&!gs.register(value,()=>secondary('quick')))throw Error(`Shortcut "${value}" could not be registered`);if(shortcut)gs.unregister(shortcut);shortcut=value;prefs.globalShortcut=value;save()}
 function setTray(enabled){host();if(enabled){if(tray)return;if(!electron.Tray||!electron.nativeImage)throw Error('Menu bar integration is unavailable');const filename=platform==='darwin'?'TrayIconTemplate.png':platform==='win32'?'Tray-Win32.ico':'TrayIconLinux.png',icon=electron.nativeImage.createFromPath(trayIconPath??path.join(root,'native-assets',filename));if(icon.isEmpty?.())throw Error('The standalone tray icon is unavailable');if(platform==='darwin')icon.setTemplateImage?.(true);tray=new electron.Tray(icon.resize({width:18,height:18}));tray.setToolTip('Claude Reference');tray.setContextMenu(electron.Menu.buildFromTemplate([{label:'Open Claude',click:showMain},{label:'Quick entry',click:()=>secondary('quick')},{label:'Quit',click:()=>electron.app.quit()}]));bind(tray,'click',()=>secondary('quick'))}else{tray?.destroy();tray=undefined}prefs.menuBarEnabled=enabled;save()}
 const menuEvent=(name,...args)=>()=>fire('MenuEvents',name,...args)
 const safeAction=action=>()=>Promise.resolve().then(action).catch(error=>{installMenu();onError(error);host().dialog?.showErrorBox?.('Claude Reference',error.message)})
 async function setComputerEnabled(value){if(!computer||!computerBridge)throw Error('The app-scoped computer provider is unavailable');if(value){if(platform!=='darwin')throw Error('App-scoped computer use requires macOS');const p=ipc('native_$_ComputerUseTcc_$_getState').value;if(p.accessibility!=='granted'||p.screenRecording!=='granted')throw Error('Grant Accessibility and Screen Recording in system settings, then enable computer use again');computer.enable(true);for(const app of prefs.computerApps||[])computer.grant(app.bundleId);try{workspace.integrations.setNativeMcpServers(await computerBridge.start())}catch(error){computer.enable(false);throw error}}else{computer.enable(false);computerBridge.close();workspace.integrations.setNativeMcpServers({})}prefs.computerUseEnabled=!!value;save();installMenu()}
 async function grantApplication(){if(!prefs.computerUseEnabled)throw Error('Enable computer use before granting an application');const result=await host().dialog.showOpenDialog(main(),{title:'Grant computer access to an application',defaultPath:'/Applications',properties:['openFile'],filters:[{name:'Applications',extensions:['app']}]});if(result.canceled)return;const selected=fs.realpathSync(result.filePaths[0]);if(path.extname(selected)!=='.app')throw Error('Choose an application bundle');const plist=path.join(selected,'Contents','Info.plist');const {execFileSync}=require('node:child_process'),info=JSON.parse(execFileSync('/usr/bin/plutil',['-convert','json','-o','-',plist],{encoding:'utf8',maxBuffer:1024*1024})),bundleId=info.CFBundleIdentifier;if(typeof bundleId!=='string')throw Error('Application has no bundle identifier');const approved=await host().dialog.showMessageBox(main(),{type:'warning',buttons:['Cancel','Grant access'],defaultId:0,cancelId:0,message:`Allow agents to see and control ${info.CFBundleDisplayName||info.CFBundleName||path.basename(selected)}?`,detail:'This enables screenshots and input for this application through the local Claude Code backend. You can revoke access from the Computer menu.'});if(approved.response!==1)return;computer.grant(bundleId);prefs.computerApps=(prefs.computerApps||[]).filter(app=>app.bundleId!==bundleId).concat([{bundleId,path:selected,name:info.CFBundleDisplayName||info.CFBundleName||bundleId}]);save();installMenu()}
 function installMenu(){const e=host();if(!e.Menu)return;menu=e.Menu.buildFromTemplate([
  ...(platform==='darwin'?[{label:e.app.getName(),submenu:[{label:'About Claude',click:()=>secondary('about')},{type:'separator'},{label:'Settings',accelerator:'Command+,',click:()=>showMain().webContents.loadURL('app://localhost/settings/general')},{type:'separator'},{role:'hide'},{role:'hideOthers'},{role:'unhide'},{type:'separator'},{role:'quit'}]}]:[]),
  {label:'File',submenu:[{label:'New window',accelerator:'CmdOrCtrl+N',click:menuEvent('newWindow')},{label:'Quick entry',click:()=>secondary('quick')},{label:'Open file…',accelerator:'CmdOrCtrl+O',click:menuEvent('openFile')},{label:'Open folder…',click:menuEvent('openFolder')},{role:'close'}]},
  {label:'Edit',submenu:['undo','redo','cut','copy','paste','selectAll'].map(role=>({role}))},
  {label:'View',submenu:[{label:'Toggle sidebar',accelerator:'CmdOrCtrl+B',click:menuEvent('toggleSidebar')},{role:'reload'},{role:'resetZoom'},{role:'zoomIn'},{role:'zoomOut'},{role:'togglefullscreen'}]},
  {label:'Window',submenu:[{role:'minimize'},{role:'zoom'},...(platform==='darwin'?[{role:'front'}]:[])]},
  {label:'Computer',submenu:[{label:'Enable app-scoped computer use',type:'checkbox',checked:!!prefs.computerUseEnabled,enabled:platform==='darwin'&&!!computer,click:item=>safeAction(()=>setComputerEnabled(item.checked))()},{label:'Grant application access…',enabled:!!prefs.computerUseEnabled,click:safeAction(grantApplication)},{label:'Accessibility settings',enabled:platform==='darwin',click:safeAction(()=>ipc('native_$_ComputerUseTcc_$_openSystemSettings',['accessibility']).value)},{label:'Screen Recording settings',enabled:platform==='darwin',click:safeAction(()=>ipc('native_$_ComputerUseTcc_$_openSystemSettings',['screenRecording']).value)},...(prefs.computerApps||[]).map(app=>({label:'Revoke '+app.name,click:()=>{computer?.revoke(app.bundleId);prefs.computerApps=prefs.computerApps.filter(row=>row.bundleId!==app.bundleId);save();installMenu()}}))]},
  {label:'Help',submenu:[...(platform!=='darwin'?[{label:'About Claude',click:()=>secondary('about')}]:[]),{label:'Claude support',click:()=>external('https://support.claude.com/en/articles/9015913-how-to-get-support')}]}]);e.Menu.setApplicationMenu(menu)
 }
 const attached=new WeakSet()
 function attachWindow(w){if(attached.has(w))return;attached.add(w);for(const [event,name]of [['enter-full-screen','fullscreenChanged'],['leave-full-screen','fullscreenChanged'],['show','visibilityChanged'],['hide','visibilityChanged'],['focus','appFocusChanged'],['blur','appFocusChanged']])bind(w,event,()=>fire('WindowState',name,name==='fullscreenChanged'?w.isFullScreen():name==='visibilityChanged'?w.isVisible():w.isFocused()))}
 async function initialize(){if(initialized)return;host();initialized=true;attachWindow(main());installMenu();if(prefs.globalShortcut)setShortcut(prefs.globalShortcut);if(prefs.menuBarEnabled)setTray(true);if(prefs.computerUseEnabled)await setComputerEnabled(true)}
 function ipc(channel,args=[],context={}){
  const pieces=channel.split('_$_'),service=pieces.at(-2),method=pieces.at(-1),w=()=>context.window||main(),done=value=>({handled:true,value}),a=args
  if(service==='Startup'){
   if(method==='isStartupOnLoginEnabled')return done(host().app.getLoginItemSettings(loginOptions()).openAtLogin)
   if(method==='setStartupOnLoginEnabled'){host().app.setLoginItemSettings({...loginOptions(),openAtLogin:!!a[0]});prefs.startupOnLogin=!!a[0];save();return done(undefined)}
   if(method==='isMenuBarEnabled')return done(!!tray)
   if(method==='setMenuBarEnabled'){setTray(!!a[0]);return done(undefined)}
  }
  if(service==='GlobalShortcut'){if(method==='getGlobalShortcut')return done(shortcut??prefs.globalShortcut??'');if(method==='setGlobalShortcut'){setShortcut(a[0]);return done(undefined)}}
  if(service==='AboutWindow'){
   if(method==='getAppName')return done(host().app.getName())
   if(method==='getBuildProps')return done(reference.buildProps)
   if(method==='openHelp'||method==='getSupport')return done(external(method==='openHelp'?'https://support.anthropic.com':'https://support.claude.com/en/articles/9015913-how-to-get-support'))
   if(method==='ancientJournal')return done(null)
  }
  if(service==='DesktopInfo'){
   if(method==='getSystemInfo')return done({app_version:reference.appVersion||host().app.getVersion(),os_version:os.release(),platform,arch:process.arch,total_memory:os.totalmem(),cpu_model:os.cpus()[0]?.model,can_elevate_to_admin:null,is_msix:false,installer_variant:null})
   if(method==='showLogsInFileManager')return done(host().shell.openPath(host().app.getPath('logs')).then(error=>{if(error)throw Error(error)}))
   if(method==='getDefaultBrowserName')throw Error('Default browser discovery is unavailable in this standalone host')
  }
  if(service==='FilePickers'&&['getDirectoryPath','getFilePath'].includes(method))return done(host().dialog.showOpenDialog(w(),{properties:[method==='getDirectoryPath'?'openDirectory':'openFile',...(a[0]?['multiSelections']:[])]}).then(r=>r.canceled?[]:r.filePaths))
  if(service==='FileSystem'){
   if(['openLocalFile','openFile','openFolder','openFileInDefaultApp','showInFolder','revealFile'].includes(method)){const file=path.resolve(decodeURIComponent(a.at(-1)));if(!fs.existsSync(file))throw Error('File does not exist');if(['showInFolder','revealFile'].includes(method)){host().shell.showItemInFolder(file);return done(undefined)}return done(host().shell.openPath(file).then(error=>{if(error)throw Error(error)}))}
   if(method==='getSystemPath')return done(host().app.getPath(a[0]))
   if(['browseFolder','browseFolders','browseFile','browseFiles'].includes(method))return done(host().dialog.showOpenDialog(w(),{properties:[method.includes('Folder')?'openDirectory':'openFile',...(method.endsWith('s')?['multiSelections']:[])]}).then(r=>r.canceled?(method.endsWith('s')?[]:null):method.endsWith('s')?r.filePaths:method==='browseFile'?{folder:path.dirname(r.filePaths[0]),name:path.basename(r.filePaths[0])}:r.filePaths[0]))
  }
  if(service==='WindowControl'){
   if(['show','focus','close'].includes(method)){w()[method]();return done(undefined)}
   if(method==='resize'){if(!a.slice(0,2).every(n=>Number.isFinite(n)&&n>=100&&n<=20000))throw Error('Invalid window dimensions');const old=w().getBounds();w().setBounds({width:Math.round(a[0]),height:Math.round(a[1]),x:old.x+Math.floor((old.width-a[0])/2),y:old.y+Math.floor((old.height-a[1])/2)},true);if(a[2]?.center)w().center();w().show();return done(undefined)}
   if(method==='setThemeMode'){if(!['system','light','dark'].includes(a[0]))throw Error('Invalid theme');host().nativeTheme.themeSource=a[0];return done(undefined)}
   if(method==='captureScreenshot')return done(w().webContents.capturePage().then(image=>(image.getSize().width>1280?image.resize({width:1280}):image).toPNG().toString('base64')))
   if(method.startsWith('report')||['setIncognitoMode','setModalScrimActive'].includes(method)){reports.set(method,a);onFrameReport(method,a,w());return done(undefined)}
  }
  if(service==='WindowState'){
   const getters={getFullscreen:()=>w().isFullScreen(),getVisibility:()=>w().isVisible(),getOnScreen:()=>w().isVisible()&&!w().isMinimized(),getKeptHidden:()=>!w().isVisible(),getAppFocused:()=>w().isFocused(),getZoomFactor:()=>w().webContents.getZoomFactor()};if(getters[method])return done(getters[method]())
  }
  if(service==='MainWindowTitleBar'){
   if(method==='titleBarReady')return done(undefined)
   if(method==='requestReloadMainView'){main().webContents.reload();return done(undefined)}
   if(method==='requestRestartApp'){host().app.relaunch();host().app.quit();return done(undefined)}
   if(method==='requestMainMenuPopup'){if(!menu)installMenu();menu.popup({window:w()});return done(undefined)}
  }
  if(service==='QuickEntry'&&method==='setRecentChats'){reports.set('recentChats',a);return done(undefined)}
  if(service==='QuickWindow'){
   if(method==='requestDismiss'){if(a[0]!=null&&String(a[0]).trim().length>=3){fire('QuickEntry','onQuickEntrySubmit',{text:String(a[0]),images:[]});showMain()}w().hide();return done(undefined)}
   if(method==='requestSkooch'){const bounds=w().getBounds(),area=host().screen.getDisplayMatching(bounds).workArea;w().setPosition(Math.max(area.x,Math.min(bounds.x,area.x+area.width-a[0])),Math.max(area.y,Math.min(bounds.y,area.y+area.height-a[1])));return done(undefined)}
  }
  if(service==='FindInPage'){
   if(method==='findInPage')return done(main().webContents.findInPage(a[0],a[1]))
   if(['stopFindInPage','endFindSession'].includes(method)){main().webContents.stopFindInPage(a[0]||'clearSelection');return done(undefined)}
  }
  if(service==='MenuEvents'){
   if(['claimEditCommands','releaseEditCommands','reportContextMenuEditor'].includes(method)){reports.set(method,a);return done(undefined)}
   if(method==='editCommandUnclaimed'){if(!['undo','redo','cut','copy','paste','selectAll'].includes(a[0]))throw Error('Unknown edit command');w().webContents[a[0]]();return done(undefined)}
  }
  if(service==='ComputerUseTcc'){
   const sp=host().systemPreferences,status=kind=>platform==='darwin'&&sp?.getMediaAccessStatus?sp.getMediaAccessStatus(kind):'not-supported'
   if(method==='getState')return done({accessibility:platform==='darwin'&&sp?.isTrustedAccessibilityClient?(sp.isTrustedAccessibilityClient(false)?'granted':'not-determined'):'not-supported',screenRecording:status('screen'),microphone:status('microphone')})
   if(method==='requestAccessibility')return done(platform==='darwin'&&sp?.isTrustedAccessibilityClient?(sp.isTrustedAccessibilityClient(true)?'granted':'not-determined'):'not-supported')
   if(method==='requestMicrophone')return done(sp?.askForMediaAccess?sp.askForMediaAccess('microphone').then(yes=>yes?'granted':'denied'):'not-supported')
   if(method==='requestScreenRecording')return done(platform==='darwin'&&status('screen')!=='granted'&&electron.desktopCapturer?.getSources?electron.desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:1,height:1}}).then(()=>status('screen')):status('screen'))
   if(method==='openSystemSettings'){const panes={accessibility:'Privacy_Accessibility',screenRecording:'Privacy_ScreenCapture',microphone:'Privacy_Microphone'};if(platform!=='darwin'||!panes[a[0]])throw Error('Unsupported privacy settings pane');return done(host().shell.openExternal('x-apple.systempreferences:com.apple.preference.security?'+panes[a[0]]))}
   if(method==='revokeGrant'&&computer){computer.revoke(a[1]);prefs.computerApps=(prefs.computerApps||[]).filter(row=>row.bundleId!==a[1]);save();return done(undefined)}
   if(method==='listInstalledApps')return done(platform==='darwin'?require('./native-apps.cjs').installedApps():[])
  }
  if(service==='DesktopNotifications'){
   if(method==='getAuthorizationStatus')return done(getNotifications?getNotifications().getAuthStatus():'notDetermined')
   if(method==='requestAuthorization'&&getNotifications)return done(getNotifications().requestAuth())
   if(method==='openNotificationSettings'&&getNotifications)return done(getNotifications().openSettings())
   if(method==='supportsNotificationActions')return done(platform==='darwin'&&!!host().Notification?.isSupported())
   if(method==='showNotification'||method==='showNotificationWithActions'){const e=host();if(!e.Notification?.isSupported())throw Error('Desktop notifications are unavailable');const config=method==='showNotification'?{title:a[0],body:a[1],tag:a[2],navigateTo:a[3]}:a[0],shown=Date.now();let route;if(config.navigateTo){const u=new URL(config.navigateTo,'app://localhost');if(!['app://localhost','https://claude.ai'].includes(u.protocol+'//'+u.hostname))throw Error('Notification navigation must remain within the local application');route=u.pathname+u.search+u.hash}const n=new e.Notification({title:config.title,body:config.body,actions:config.actions?.map(action=>({type:'button',text:action.title}))});n.on('action',(_event,index)=>{const action=config.actions?.[index];if(action)fire('DesktopNotifications','notificationAction',{tag:config.tag,token:config.token,actionId:action.id,sinceShownMs:Date.now()-shown})});n.on('click',()=>{showMain();if(route)main().webContents.loadURL('app://localhost'+route)});n.show();return done(undefined)}
   if(method==='setProjectPromptsWaiting'){if(!Number.isInteger(a[0])||a[0]<0||a[0]>999)throw Error('Invalid waiting prompt count');host().app.dock?.setBadge(a[0]?String(a[0]):'');return done(undefined)}
   if(['requestAuthorization','openNotificationSettings'].includes(method))throw Error('Notification authorization requires platform notification support, unavailable in this host')
  }
  if(service==='Dictation'&&method==='getStreamCredential')throw Error('Cloud dictation credentials are unavailable to the independent backend')
  return {handled:false}
 }
 function dispose(){computer?.enable(false);computerBridge?.close();workspace.integrations?.setNativeMcpServers({});for(const off of listeners.splice(0))off();if(shortcut)electron?.globalShortcut?.unregister(shortcut);tray?.destroy();tray=undefined;for(const w of windows.values())if(!w.isDestroyed())w.close();windows.clear();initialized=false}
 return {ipc,initialize,attachWindow,dispose,secondary,setComputerEnabled,grantApplication,hasTray:()=>!!tray,capabilities:()=>({desktop:!!electron,computerUse:!!computer,cloudDictation:false,reason:electron?null:'Native operations require the standalone Electron application'}),reports}
}
module.exports={createNative}
