// Serve the recovered UI without launching Electron or loading Claude's real profile.
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { createAdapter } = require('./adapter.cjs')
const { createWorkspace } = require('./workspace.cjs')
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.mp3': 'audio/mpeg' }
function bridgeSource(preload, version='Local reference', folder='', electronVersion='44.7.0') {
  return `(() => {
    if(window.top!==window)return;
    Object.defineProperty(navigator, 'userAgent', {value:navigator.userAgent+' Claude/'+${JSON.stringify(version)}, configurable:true});
    const listeners = new Map();
    const request = async (channel, args=[]) => {
      if(['CoworkFilePreview_$_isEnabled','CoworkFilePreview_$_isEpitaxyPreviewEnabled'].some(suffix=>channel.endsWith(suffix)))return false;
      if(channel.endsWith('LocalAgentModeSessions_$_browseAndAddTrustedFolder')){const selected=window.prompt('Folder path',${JSON.stringify(folder)});if(!selected)return 'cancelled';await request(channel.replace('browseAndAddTrustedFolder','addTrustedFolder'),[selected]);return 'added'}
      if(channel.endsWith('LocalAgentModeSessions_$_browseAndGrantRemoteSessionFolder')){const selected=window.prompt('Folder path',${JSON.stringify(folder)});if(!selected)return {ok:false,error:'Folder selection cancelled'};return request(channel.replace('browseAndGrantRemoteSessionFolder','addFolderToSession'),[args[0],selected])}
      if(channel.endsWith('FilePickers_$_getDirectoryPath')){const value=window.prompt('Folder path',${JSON.stringify(folder)});return value?[value]:[]}
      if(channel.endsWith('FilePickers_$_getFilePath')){const file=window.prompt('File path',${JSON.stringify(folder)});return file?[file]:[]}
      if(channel.endsWith('FileSystem_$_browseFolder'))return window.prompt('Folder path',${JSON.stringify(folder)})||null;
      if(channel.endsWith('FileSystem_$_browseFolders')){const value=window.prompt('Folder paths, one per line',${JSON.stringify(folder)});return value?value.split('\\n').filter(Boolean):[]}
      if(channel.endsWith('FileSystem_$_browseFile')){const file=window.prompt('File path',${JSON.stringify(folder)});if(!file)return null;const cut=file.lastIndexOf('/');return {folder:file.slice(0,cut),name:file.slice(cut+1)}}
      if(channel.endsWith('FileSystem_$_browseFiles')){const file=window.prompt('File paths, one per line',${JSON.stringify(folder)});return file?file.split('\\n').filter(Boolean):[]}
      const response = await fetch('/__reference/invoke', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({channel,args})});
      const value = await response.json(); if(value.error) throw Error(value.error); return value.result;
    };
    const ipcRenderer = {
      invoke: (channel,...args) => request(channel,args),
      send: (channel,...args) => {request(channel,args).catch(console.error)},
      sendSync: (channel,...args) => {const xhr=new XMLHttpRequest();xhr.open('POST','/__reference/invoke',false);xhr.setRequestHeader('Content-Type','application/json');xhr.send(JSON.stringify({channel,args}));return JSON.parse(xhr.responseText)},
      on: (channel,fn) => {let handlers=listeners.get(channel);if(!handlers)listeners.set(channel,handlers=new Set());handlers.add(fn);return ipcRenderer},
      removeListener: (channel,fn) => {listeners.get(channel)?.delete(fn);return ipcRenderer},
      removeAllListeners: channel=>{listeners.delete(channel);return ipcRenderer},
      once: (channel,fn) => {const handler=(...args)=>{ipcRenderer.removeListener(channel,handler);fn(...args)};return ipcRenderer.on(channel,handler)},
      postMessage: () => {throw Error('Native MessagePort transport is unavailable in the browser runtime')}
    };
    const handle= data=>{if(data.suffix==='Reference_$_sourceUpdated')window.dispatchEvent(new CustomEvent('reference-source-updated',{detail:data.args[0]}));if(data.suffix==='LocalAgentModeSessions_$_onDirectMcpServerStatusesChanged'&&data.args[0]?.some(server=>server.isConnected))document.getElementById('reference-auth-link')?.remove();if(data.suffix==='Reference_$_openExternal'){const url=data.args[0];if(/^https?:/.test(url)){const opened=window.open(url,'_blank','noopener');if(!opened){document.getElementById('reference-auth-link')?.remove();const prompt=document.createElement('a');prompt.id='reference-auth-link';prompt.href=url;prompt.target='_blank';prompt.rel='noopener';prompt.textContent='Continue connector sign-in';prompt.style.cssText='position:fixed;top:16px;right:16px;z-index:100000;background:#333;color:#fff;padding:12px 18px;border-radius:8px';prompt.onclick=()=>prompt.remove();document.body.append(prompt)}}}if(data.suffix==='reference_$_openSecondary'){const intent=data.args[0];let panel=document.getElementById('reference-secondary');if(!panel){panel=document.createElement('aside');panel.id='reference-secondary';panel.style.cssText='position:fixed;right:12px;top:60px;bottom:12px;width:min(48vw,900px);z-index:99999;background:#181818;border:1px solid #383838;border-radius:12px;overflow:hidden;box-shadow:0 8px 40px #0008';const close=document.createElement('button');close.textContent='Close preview';close.style.cssText='height:36px;background:#222;color:#ddd;border:0;padding:8px 16px';close.onclick=()=>panel.remove();panel.append(close);const frame=document.createElement('iframe');frame.sandbox='allow-scripts allow-forms allow-downloads';frame.style.cssText='width:100%;height:calc(100% - 36px);border:0;background:#fff';panel.append(frame);document.body.append(panel)}panel.querySelector('iframe').src=intent.url}if(data.suffix==='reference_$_closePreview')document.getElementById('reference-secondary')?.remove();for(const [name,handlers] of listeners)if(name===data.channel || name.endsWith(data.suffix))for(const handler of handlers)handler({ports:[]},...data.args)};if(window.claudeReferenceBus)window.claudeReferenceBus.listen(handle);else{const events=new EventSource('/__reference/events');events.onmessage=event=>handle(JSON.parse(event.data))};
    const frame={routingId:1,frameToken:'reference',top:{routingId:1,frameToken:'reference'},setZoomFactor:()=>{},getZoomFactor:()=>1};
    const electron={ipcRenderer,contextBridge:{exposeInMainWorld:(name,value)=>{window[name]=value},executeInMainWorld:({func,args=[]})=>new Function('args','return ('+func.toString()+')(...args)')(args)},webFrame:frame,webUtils:{getPathForFile:()=>''}};
    const proc={isMainFrame:true,type:'renderer',platform:'darwin',arch:'arm64',versions:{electron:${JSON.stringify(electronVersion)},chrome:'148.0.0.0'},env:{},argv:['--desktop-managed-config='+JSON.stringify({deploymentMode:'1p',disableEssentialTelemetry:true,disableNonessentialTelemetry:true})]};
    const require=name=>{if(name==='electron'||name==='electron/renderer')return electron;throw Error('Unexpected preload dependency: '+name)};
    new Function('require','process',${JSON.stringify(preload)})(require,proc);
    window.claudeReference={observations:()=>fetch('/__reference/observations').then(r=>r.json()),runtime:'browser-local'};
  })();`
}
async function readJSON(request) {
  const chunks=[];let length=0
  for await (const chunk of request) {length+=chunk.length;if(length>30*1024*1024)throw Object.assign(Error('Request too large'),{status:413});chunks.push(chunk)}
  const bytes=Buffer.concat(chunks)
  if(request.headers['content-type']?.startsWith('multipart/form-data')){
    const form=await new Request('http://local',{method:'POST',headers:{'Content-Type':request.headers['content-type']},body:bytes}).formData(),body={}
    for(const [key,value] of form){if(typeof value==='string')body[key]=value;else{body.file_name=value.name;body.file_type=value.type;body.base64=Buffer.from(await value.arrayBuffer()).toString('base64')}}
    return body
  }
  return chunks.length ? JSON.parse(bytes.toString()) : {}
}
async function serve(root, options={}) {
  root=path.resolve(root)
  const releaseRuntime=require('./runtime-lock.cjs').acquireRuntime(root)
  try{
  const reference=JSON.parse(fs.readFileSync(path.join(root,'reference.json'),'utf8'))
  const dataset=fs.existsSync(path.join(root,'dataset.json')) ? JSON.parse(fs.readFileSync(path.join(root,'dataset.json'),'utf8')) : {}
  const observers=new Map(),observations={api:[],ipc:[],errors:[],missing:[]}
  function emit(frame,client){for(const [observer,owner]of observers)if(!client||owner===client)observer.write('data: '+JSON.stringify(frame)+'\n\n')}
  const folder=path.join(root,'workspace');fs.mkdirSync(folder,{recursive:true})
  const workspace=createWorkspace({referenceRoot:root,dataset,backend:options.backend,folder,buildProps:reference.buildProps,stateFile:options.stateFile||path.join(root,'workspace-state.json'),emit:event=>emit(event)})
  const {createStreamMux,streamClientSource}=require('./stream-mux.cjs'),mux=createStreamMux({workspace,emit})
  const adapter=createAdapter({root,dataset:workspace.dataset,buildProps:reference.buildProps})
  const sync=options.autoSync?require('./auto-sync.cjs').createAutoSync({output:root,excludeSessionIds:()=>workspace.dataset.sessions.map(row=>row.executionSessionId).filter(Boolean),...(typeof options.autoSync==='object'?options.autoSync:{}),onDataset:next=>workspace.refreshImported(next),onError:error=>observations.errors.push('Auto sync: '+error.message)}):undefined
  const assets=options.autoSync?require('./auto-assets.cjs').createAssetSync({root,onUpdate:update=>{if(update.type==='frontend-updated'){Object.assign(reference,JSON.parse(fs.readFileSync(path.join(root,'reference.json'),'utf8')));emit({suffix:'Reference_$_sourceUpdated',args:[{kind:'frontend-update',revision:update.revision,entry:update.entry}]})}},onError:error=>observations.errors.push('Asset sync: '+error.message)}):undefined
  sync?.start();assets?.start()
  const cookie=crypto.randomBytes(24).toString('hex')
  const preload=fs.readFileSync(path.join(root,'vendor/desktop/.vite/build/mainView.js'),'utf8')
  const server=http.createServer(async(request,response)=>{
    const url=new URL(request.url,'http://localhost'),pathname=url.pathname
    try {
      const isMutation=!['GET','HEAD'].includes(request.method)
      // A local UI may control workspace state; foreign pages must not gain that access.
      const host=request.headers.host
      if(![`localhost:${server.address().port}`,`127.0.0.1:${server.address().port}`].includes(host)){response.writeHead(403);response.end('Foreign host');return}
      if(request.headers.origin && request.headers.origin!==`http://${host}`) {response.writeHead(403);response.end('Foreign origin');return}
      if(isMutation && !request.headers.cookie?.split(';').some(value=>value.trim()===`claude_reference=${cookie}`)) {response.writeHead(403);response.end('Missing local session');return}
      response.setHeader('Cache-Control','no-store')
      response.setHeader('X-Content-Type-Options','nosniff')
      if(pathname==='/__reference/events') {
        response.writeHead(200,{'Content-Type':'text/event-stream','Connection':'keep-alive'});response.write(': connected\n\n');const client=url.searchParams.get('client')||'';observers.set(response,client)
        const timer=setInterval(()=>response.write(': heartbeat\n\n'),15000)
        request.on('close',()=>{clearInterval(timer);observers.delete(response);if(client)mux.closeClient(client)});return
      }
      const otherOrigin='http://'+(host.startsWith('localhost:')?'127.0.0.1':'localhost')+':'+server.address().port
      if(pathname==='/__reference/stream-client.js'){response.setHeader('Content-Type','text/javascript');response.end(streamClientSource());return}
      if(pathname.startsWith('/__reference/artifact-renderer')||(pathname==='/'&&url.searchParams.get('parentOrigin')===otherOrigin&&url.searchParams.get('contentType')?.startsWith('text/html'))){response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src blob:; img-src data: blob:; connect-src 'none'; sandbox allow-scripts allow-same-origin"});response.end(require('./secondary.cjs').artifactRenderer());return}
      if(pathname.startsWith('/__reference/secondary/')){const preview=workspace.secondary.serve(pathname.split('/').at(-1));response.writeHead(preview.status,preview.headers||{});response.end(preview.body);return}
      let result
      if(pathname==='/__reference/stream/subscribe')result=await mux.subscribe(await readJSON(request))
      else if(pathname==='/__reference/stream/cancel'){const {id,client}=await readJSON(request);result={cancelled:mux.cancel(id,client)}}
      else if(pathname==='/__reference/invoke') {
        const {channel,args=[]}=await readJSON(request)
        if(typeof channel!=='string'||!Array.isArray(args))throw Object.assign(Error('Invalid IPC request'),{status:400})
        observations.ipc.push(channel)
        try {result={result:await workspace.ipc(channel,args,adapter)}} catch(error) {observations.errors.push(channel+': '+error.message);result={error:error.message}}
      } else if(pathname==='/__reference/refresh-state')result={busy:workspace.dataset.sessions.some(row=>row.isRunning||row.turnRunning)}
      else if(pathname==='/__reference/sync-status')result={state:sync?.getStatus()||{enabled:false},assets:assets?.getStatus()||{enabled:false}}
      else if(pathname==='/__reference/observations') result=observations
      else if(pathname==='/__reference/bridge.js') {response.setHeader('Content-Type','text/javascript');response.end(bridgeSource(preload,reference.appVersion,folder,reference.electronVersion||'44.7.0'));return}
      else if(/^\/(?:edge-)?api\//.test(pathname)||pathname.startsWith('/v1/')) {
        observations.api.push({method:request.method,path:pathname})
        const body=isMutation?await readJSON(request):{}
        const api=await workspace.api(pathname,request.method,body,adapter,url.searchParams)
        response.statusCode=api.status
        if(api.status>=400)observations.errors.push(request.method+' '+pathname+': '+(api.body?.error?.message||api.status))
        if(api.stream){response.setHeader('Content-Type','text/event-stream');const reader=api.stream.getReader();let ended=false;response.on('close',()=>{if(!ended)reader.cancel().catch(()=>{})});try{for(;;){const {done,value}=await reader.read();if(done)break;response.write(Buffer.from(value))}}finally{ended=true;response.end()}return}
        if(api.status===204){response.end();return}result=api.body
      } else {
        const base=path.join(root,'vendor/frontend')
        let file=path.resolve(base,'.'+decodeURIComponent(pathname))
        if(file!==base&&!file.startsWith(base+path.sep)){response.writeHead(403);response.end();return}
        if(!fs.existsSync(file)||!fs.statSync(file).isFile()) {
          if(path.extname(file)){observations.missing.push(pathname);response.writeHead(404);response.end('Missing extracted asset');return}
          file=path.join(root,'index.html')
        }
        let bytes=fs.readFileSync(file)
        const rendererOrigin='http://'+(host.startsWith('localhost:')?'127.0.0.1':'localhost')+':'+server.address().port
        if(['.js','.css','.html'].includes(path.extname(file)))bytes=Buffer.from(bytes.toString().replaceAll('https://assets-proxy.anthropic.com/claude-ai/v2/','/').replace('userContentRendererUrl:"https://www.claudeusercontent.com"','userContentRendererUrl:'+JSON.stringify(rendererOrigin)))
        if(file===path.join(root,'index.html')) {
          const storage={'LSS-userThemeMode':JSON.stringify(workspace.dataset.preferences?.userThemeMode||'light'),...(workspace.dataset.layout&&{'dframe-store':JSON.stringify(workspace.dataset.layout)})}
          // Seed once: subsequent navigation must retain user interactions.
          const seed=JSON.stringify(storage).replaceAll('<','\\u003c')
          bytes=Buffer.from(bytes.toString().replace('<script type="module"',`<script>if(!localStorage.getItem('reference-seeded')){for(const [k,v] of Object.entries(${seed}))localStorage.setItem(k,v);localStorage.setItem('reference-seeded','1')}${require('./sidebar-state.cjs').sidebarBootstrapSource(workspace.dataset.sidebarImport)}</script><script src="/__reference/stream-client.js"></script><script src="/__reference/bridge.js"></script><script>${require('./live-sync-client.cjs').liveSyncClientSource()}</script><script type="module"`))
          response.setHeader('Set-Cookie',`claude_reference=${cookie}; HttpOnly; SameSite=Strict; Path=/`)
          response.setHeader('Content-Security-Policy',`default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; frame-src 'self' blob: http://localhost:${server.address().port} http://127.0.0.1:${server.address().port}; object-src 'none'`)
        }
        if(path.extname(file)==='.js')bytes=Buffer.from(require('./renderer-state.cjs').instrumentRendererModule(bytes.toString()))
        response.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');response.end(bytes);return
      }
      response.setHeader('Content-Type','application/json');response.end(JSON.stringify(result))
    }catch(error){observations.errors.push(error.message);response.writeHead(error.status||500,{'Content-Type':'application/json'});response.end(JSON.stringify({error:error.message}))}
  })
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(options.port??8766,'127.0.0.1',resolve)})
  return {server,workspace,observations,sync,assets,url:`http://localhost:${server.address().port}`,close:async()=>{await sync?.stop();assets?.stop();return new Promise(resolve=>{mux.dispose();workspace.dispose();for(const observer of observers.keys())observer.end();server.close(()=>{releaseRuntime();resolve()})})}}
  }catch(error){releaseRuntime();throw error}
}
module.exports={serve,bridgeSource}
