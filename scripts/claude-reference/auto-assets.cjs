const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto')
const {execFile,execFileSync}=require('node:child_process'),{promisify}=require('node:util')
const {inventory,readBody}=require('./cache.cjs'),{assetReferences}=require('./extract.cjs')
const run=promisify(execFile),origin='https://assets-proxy.anthropic.com/claude-ai/v2'
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex')
function appInfo(app){const plist=path.join(app,'Contents','Info.plist'),asar=path.join(app,'Contents','Resources','app.asar');let version;try{version=execFileSync('/usr/bin/plutil',['-extract','CFBundleShortVersionString','raw','-o','-',plist],{encoding:'utf8',timeout:2000}).trim()}catch{}let fingerprint;try{const s=fs.statSync(asar);fingerprint=s.size+':'+s.mtimeMs}catch{}return {version,fingerprint}}
async function fetchPublic(relative){if(!/^\/assets\/[A-Za-z0-9_./-]+$/.test(relative)||relative.includes('..'))throw Error('Invalid public asset path');return (await run('curl',['--fail','--silent','--show-error','--max-time','20','--proto','=https',origin+relative],{encoding:'buffer',maxBuffer:32*1024*1024})).stdout}
function createAssetSync({root,intervalMs=60000,onUpdate=()=>{},onError=()=>{},app='/Applications/Claude.app',cache=path.join(os.homedir(),'Library/Application Support/Claude/Cache/Cache_Data'),scan=()=>inventory(cache),read=entry=>readBody(entry.file),getAppInfo=()=>appInfo(app),fetchAsset=fetchPublic,maxBytes=128*1024*1024,maxAssets=5000,maxMillis=120000,reserveBytes=128*1024*1024,validateCandidate,initialDelayMs=30000}={}){
 root=path.resolve(root);let timer,stopped=true,running=false,baselineFingerprint,lastError,generation=0
 let status={state:'idle',automaticFrontendRefresh:true,automaticDesktopCompatibility:false}
 const notify=async(update)=>{try{await onUpdate(update)}catch(error){onError(error)}}
 const emitError=error=>{if(error.message!==lastError){lastError=error.message;try{onError(error)}catch{}}}
 const atomic=(file,bytes)=>{const temporary=file+'.'+crypto.randomUUID()+'.tmp';fs.writeFileSync(temporary,bytes,{mode:0o600});fs.renameSync(temporary,file)}
 async function audit(){
  if(running)return {state:'busy'};running=true;let stage;const epoch=generation,deadline=Date.now()+maxMillis
  const check=()=>{if(generation!==epoch)throw Error('Frontend refresh was cancelled');if(Date.now()>deadline)throw Error('Frontend refresh exceeded its time budget')}
  try{
   const reference=JSON.parse(fs.readFileSync(path.join(root,'reference.json'),'utf8')),installed=getAppInfo()
   if(baselineFingerprint===undefined)baselineFingerprint=installed.fingerprint
   const desktopChanged=!!(installed.version&&reference.appVersion&&installed.version!==reference.appVersion||baselineFingerprint&&installed.fingerprint&&baselineFingerprint!==installed.fingerprint)
   if(desktopChanged&&!status.desktopUpdateRequired)await notify({type:'desktop-update-ready',installedVersion:installed.version,referenceVersion:reference.appVersion,requiresCompatibilityReview:true})
   status={...status,desktopUpdateRequired:desktopChanged,installedVersion:installed.version,checkedAt:new Date().toISOString(),state:'checking'}
   if(desktopChanged){status={...status,state:'backend-update-required'};return {...status}}
   const entries=scan(),values=[...entries.values()],latest=pattern=>values.filter(row=>pattern.test(row.path)).sort((a,b)=>b.mtime-a.mtime)[0]
   const entry=latest(/\/index-[^/]+\.js$/),styles=latest(/\/shared-styles-[^/]+\.css$/)
   const themes=values.filter(row=>row.path.endsWith('.css')).sort((a,b)=>b.mtime-a.mtime)
   const theme=themes.find(row=>read(row).includes(Buffer.from('--font-open-dyslexic')))
   if(!entry||!styles||!theme){status={...status,state:'waiting-for-cached-frontend'};return {...status}}
   const revision=digest(Buffer.from([entry.path,styles.path,theme.path].join('\n')))
   const currentStyles=(reference.artifacts||[]).find(row=>/\/shared-styles-[^/]+\.css$/.test(row.path))?.path
   if(reference.frontendAssetRevision===revision||reference.entry===entry.path&&reference.theme===theme.path&&currentStyles===styles.path){status={...status,state:'current',entry:reference.entry};return {...status}}
   if(entry.path!==reference.entry&&entry.mtime<=Date.parse(reference.entryCachedAt||0)){status={...status,state:'older-cache-ignored'};return {...status}}
   const preload=path.join(root,'vendor/desktop/.vite/build/mainView.js');if(!fs.existsSync(preload)||!fs.statSync(preload).size)throw Error('Existing desktop preload is missing; frontend refresh was not applied')
   stage=path.join(root,'.asset-stage-'+crypto.randomUUID());fs.mkdirSync(stage,{recursive:true})
   const base=path.join(root,'vendor/frontend'),queue=[entry.path,styles.path,theme.path],visited=new Set(),artifacts=[];let bytesStaged=0
   while(queue.length){check();const relative=queue.shift();if(visited.has(relative))continue;visited.add(relative);if(visited.size>maxAssets)throw Error('Frontend dependency graph exceeds the asset limit')
    if(!/^\/assets\/[A-Za-z0-9_./-]+$/.test(relative)||relative.includes('..'))throw Error('Asset path escaped the frontend graph')
    const target=path.join(base,relative.slice(1)),cached=entries.get(relative);let bytes,source
    if(cached){bytes=Buffer.from(read(cached));source='local-static-cache'}else if(fs.existsSync(target)){bytes=fs.readFileSync(target);source='existing-local-asset'}else{bytes=Buffer.from(await fetchAsset(relative));source='public-static-cdn'}
    if(!bytes.length)throw Error('Empty frontend asset: '+relative)
    if(/\.(js|css)$/.test(relative)&&(bytes.includes(0)||/^\s*(?:<!doctype|<html|<head|<body)/i.test(bytes.toString())))throw Error('Invalid frontend source body: '+relative)
    if(fs.existsSync(target)){if(digest(fs.readFileSync(target))!==digest(bytes))throw Error('An immutable frontend asset changed at the same path: '+relative)}else{
     bytesStaged+=bytes.length;if(bytesStaged>maxBytes)throw Error('Frontend refresh exceeds the staging budget')
     if(fs.statfsSync){const disk=fs.statfsSync(root);if(disk.bavail*disk.bsize<bytes.length+reserveBytes)throw Error('Insufficient free space for a safe frontend refresh')}
     const file=path.join(stage,relative.slice(1));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes)
    }
    artifacts.push({path:relative,sha256:digest(bytes),bytes:bytes.length,source});if(/\.(js|css)$/.test(relative))queue.push(...assetReferences(bytes.toString(),relative))
   }
   const css=[...new Set([...artifacts.filter(row=>/\/shared-frame-[^/]+\.css$/.test(row.path)).map(row=>row.path),theme.path,styles.path])]
   const html='<!doctype html><html lang="en" data-theme="claude" data-mode="light" data-color-version="v2" data-document-variant="full" data-density="comfortable" class="cds-root h-screen antialiased"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Claude Reference</title>'+css.map(file=>`<link rel="stylesheet" href="${file}">`).join('')+`<script type="module" src="${entry.path}"></script></head><body><div id="root"></div><div id="portal-root"></div></body></html>`
   const candidate={...reference,entry:entry.path,entryCachedAt:new Date(entry.mtime).toISOString(),theme:theme.path,frontendAssetRevision:revision,frontendRefreshedAt:new Date().toISOString(),artifacts,missing:[],frontendOnlyRefresh:true}
   if(validateCandidate)await validateCandidate({stage,base,html,reference:candidate})
   check();const history=path.join(root,'.asset-history',Date.now()+'-'+revision.slice(0,12));fs.mkdirSync(history,{recursive:true});for(const file of ['reference.json','index.html'])fs.copyFileSync(path.join(root,file),path.join(history,file))
   // Publish only after the entire graph validates. Versioned files are additive;
   // old entry points remain intact and a failed publication restores metadata.
   try{for(const row of artifacts){const staged=path.join(stage,row.path.slice(1));if(!fs.existsSync(staged))continue;const target=path.join(base,row.path.slice(1));fs.mkdirSync(path.dirname(target),{recursive:true});if(!fs.existsSync(target))fs.renameSync(staged,target)}atomic(path.join(root,'reference.json'),JSON.stringify(candidate,null,2)+'\n');atomic(path.join(root,'index.html'),html)}catch(error){for(const file of ['reference.json','index.html'])atomic(path.join(root,file),fs.readFileSync(path.join(history,file)));throw error}
   lastError=undefined;status={...status,state:'frontend-updated',entry:entry.path,revision,assets:artifacts.length,bytesStaged,previousVersion:history}
   await notify({type:'frontend-updated',entry:entry.path,revision,assets:artifacts.length,desktopUpdateRequired:desktopChanged,previousVersion:history});return {...status}
  }catch(error){status={...status,state:'update-blocked',error:error.message};emitError(error);return {...status}}finally{running=false;if(stage)fs.rmSync(stage,{recursive:true,force:true})}
 }
 function schedule(delay){timer=setTimeout(async()=>{if(stopped)return;await audit();if(!stopped)schedule(intervalMs)},delay);timer.unref?.()}
 return {audit,start(){if(!stopped)return;stopped=false;schedule(initialDelayMs)},stop(){stopped=true;generation++;clearTimeout(timer)},getStatus:()=>({...status,running})}
}
module.exports={createAssetSync,appInfo,fetchPublic}
