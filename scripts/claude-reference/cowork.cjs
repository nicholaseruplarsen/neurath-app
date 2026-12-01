// Independent host execution; this module never claims to provide Claude's VM isolation.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
function createCowork({workspace,runner,root,emit=()=>{},open=()=>{},pickFolder=()=>null,nativePreview=false}={}) {
  root=path.resolve(root);fs.mkdirSync(root,{recursive:true})
  const stateFile=path.join(root,'cowork-state.json')
  const state=fs.existsSync(stateFile)?JSON.parse(fs.readFileSync(stateFile,'utf8')):{version:1,folders:[],draftFolders:[],spaces:[],memories:{},artifacts:[],remoteSpaces:[]}
  if(state.version!==1)throw Error('Unsupported Cowork state version')
  const save=()=>{const temp=stateFile+'.tmp';fs.writeFileSync(temp,JSON.stringify(state),{mode:0o600});fs.renameSync(temp,stateFile)}
  const pendingWrites=new Map(),cleanups=new Map();let previewSeq=0
  const copy=value=>structuredClone(value)
  const sessions=()=>workspace.dataset.sessions.filter(row=>row.sessionType==='cowork')
  // The original renderer already has a host-execution branch. Our independent
  // sessions use that branch, rather than pretending that a VM was downloaded.
  for(const row of sessions())if(row.hostLoopMode!==true)workspace.patchSession(row.sessionId,{hostLoopMode:true,...typeof row.hostLoopMode==='boolean'&&{originalHostLoopMode:row.hostLoopMode}})
  const session=id=>{const row=workspace.local(id);if(row.sessionType!=='cowork')throw Error('Not a Cowork session');return row}
  function folder(value){if(typeof value!=='string')throw Error('Folder path required');const result=fs.realpathSync(value);if(!fs.statSync(result).isDirectory())throw Error('Folder is not a directory');return result}
  function within(value,roots){const real=fs.realpathSync(value);if(!roots.some(root=>real===root||real.startsWith(root+path.sep)))throw Error('File is outside granted folders');return real}
  function space(id){const row=state.spaces.find(row=>row.id===id);if(!row)throw Error('Space is not in this workspace');return row}
  function spaceChanged(row,type='updated'){row.updatedAt=Date.now();save();emit({suffix:'CoworkSpaces_$_onSpaceEvent',args:[{type,space:copy(row)}]});return copy(row)}
  function artifact(id){const row=state.artifacts.find(row=>row.id===id);if(!row)throw Error('Artifact is not in this workspace');return row}
  function registerArtifact({sessionId,file,name,id}) {
    const s=session(sessionId),source=within(file,[s.cwd,...s.userSelectedFolders]);if(!fs.statSync(source).isFile())throw Error('Artifact source is not a file')
    const html=fs.readFileSync(source,'utf8');if(Buffer.byteLength(html)>20*1024*1024)throw Error('Artifact exceeds 20 MiB')
    let row=state.artifacts.find(row=>row.id===(id||source));if(!row){row={id:id||crypto.randomUUID(),sourcePath:source,name:name||path.basename(source),createdAt:Date.now(),createdBySessionId:sessionId,createdBySessionType:'cowork',versions:[],isStarred:false};state.artifacts.push(row)}
    const digest=crypto.createHash('sha256').update(html).digest('hex');if(row.contentHash===digest)return copy(row);row.contentHash=digest
    const version=(row.versions.at(-1)||0)+1,dir=path.join(root,'artifacts',row.id)
    if(!/^[\w-]+$/.test(row.id))throw Error('Invalid artifact identifier')
    fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,version+'.html'),html,{mode:0o600});row.versions.push(version);row.updatedAt=Date.now();row.lastModifiedBySessionId=sessionId;save();emit({suffix:'CoworkArtifacts_$_onArtifactsChanged',args:[]});return copy(row)
  }
  function forward(event) {
    const row=workspace.dataset.sessions.find(row=>row.sessionId===event.sessionId);if(row?.sessionType!=='cowork')return
    const content=event.message?.message?.content
    if(Array.isArray(content))for(const block of content) {
      if(block.type==='tool_use'&&['Write','Edit','MultiEdit'].includes(block.name)&&block.input?.file_path)pendingWrites.set(block.id,{sessionId:row.sessionId,file:block.input.file_path})
      if(block.type==='tool_result'&&!block.is_error&&pendingWrites.has(block.tool_use_id)) {
        const output=pendingWrites.get(block.tool_use_id);pendingWrites.delete(block.tool_use_id)
        try {
          const real=within(path.resolve(row.cwd,output.file),[row.cwd,...row.userSelectedFolders]);if(!fs.statSync(real).isFile())continue
          const detected={hostPath:real,fileName:path.basename(real),timestamp:Date.now()},files=[...(row.fsDetectedFiles||[]).filter(item=>item.hostPath!==real),detected]
          workspace.patchSession(row.sessionId,{fsDetectedFiles:files});emit({suffix:'LocalAgentModeSessions_$_onEvent',args:[{type:'fs_file_detected',sessionId:row.sessionId,fsFile:detected}]})
          if(/\.html?$/i.test(real))registerArtifact({sessionId:row.sessionId,file:real,id:crypto.createHash('sha256').update(real).digest('hex').slice(0,32)})
        }catch(error){emit({suffix:'LocalAgentModeSessions_$_onEvent',args:[{type:'error',sessionId:row.sessionId,error:'Output discovery: '+error.message}]})}
      }
    }
    emit({suffix:'LocalAgentModeSessions_$_onEvent',args:[event]});if(event.type==='tool_permission_request')emit({suffix:'LocalAgentModeSessions_$_onToolPermissionRequest',args:[event.request]})
  }

  function readFile(file,roots){const target=within(file,roots),stat=fs.statSync(target);if(!stat.isFile()||stat.size>20*1024*1024)throw Error('File must be a regular file below 20 MiB');const bytes=fs.readFileSync(target),binary=bytes.includes(0);return {content:bytes.toString(binary?'base64':'utf8'),encoding:binary?'base64':'utf8',mimeType:binary?'application/octet-stream':'text/plain',fileName:path.basename(target),checkedPlainFile:true}}
  async function ipc(service,method,args=[]) {
    if(service==='ComputerUseLivePreview') {
      if(method.includes('_$store$_getState'))return {active:false}
      if(method==='setFps'){if(!Number.isFinite(args[0])||args[0]<1||args[0]>60)throw Error('Preview frame rate must be between 1 and 60');state.previewFps=args[0];save();return}
      if(method==='setSubscribed'){if(args[1])workspace.local(args[0]);return}
      throw Error('Computer-use capture is unavailable in the independent host backend')
    }
    if(service==='ClaudeVM') {
      if(method==='getDownloadStatus')return 'not_downloaded'
      if(method==='getRunningStatus')return 'offline'
      if(method==='isHostLoopModeEnabled')return true
      if(method==='isHostLoopDevOverrideActive')return false
      if(method.startsWith('apiReachability_$store$_getState'))return {reachability:'unknown',willTryRecover:false}
      if(method.startsWith('hostIPv6Notice_$store$_getState'))return 'none'
      if(method==='setYukonSilverConfig'){state.vmPreferences=copy(args[0]);save();return}
      if(method==='startVM'||method==='restartVM') {
        // The original renderer prepares its workspace through this RPC even in
        // host-loop mode. Prepare the independent host, without claiming a VM boot.
        const command=runner?.command,candidates=typeof command==='string'?(path.isAbsolute(command)?[command]:(process.env.PATH||'').split(path.delimiter).map(dir=>path.join(dir,command))):[]
        const available=candidates.some(file=>{try{fs.accessSync(file,fs.constants.X_OK);return fs.statSync(file).isFile()}catch{return false}})
        if(available&&fs.statSync(root).isDirectory())return {success:true,backend:'claude-code-host',vm:false}
        return {success:false,error:'Claude Code executable is unavailable; install Claude Code before starting a local Cowork task.'}
      }
      if(method==='download')return {success:false,error:'The independent backend runs Claude Code on the host; the original Claude VM is not distributed with this template.'}
      if(method==='checkVirtualMachinePlatform')return false
      if(method==='enableVirtualMachinePlatform')return {success:false,restartNeeded:false,error:'Native VM installation is unavailable in the independent backend.'}
      throw Error('Native VM operation is unavailable: '+method)
    }
    if(service==='LocalAgentModeSessions') {
      if(method.startsWith('interactiveAuth_$store$_getState'))return null
      if(method.startsWith('sessionsBridgeStatus_$store$_getState'))return {conflict:false,dispatchAgentName:null,remoteOrchestratorMode:false}
      if(method==='setSpSectionPrompts'){if(!args[0]||typeof args[0]!=='object'||Buffer.byteLength(JSON.stringify(args[0]))>1024*1024)throw Error('System prompt sections must be an object below 1 MiB');state.promptSections=copy(args[0]);save();return}
      if(method==='refetchMyAccess')return
      if(method==='getManagedAskToolNames')return {names:[],complete:true}
      if(method==='getDirectMcpServerStatuses')return []

      if(method==='start') {
        if(!runner)throw Error('Claude Code execution is not enabled')
        const info=args[0]||{},selected=(info.userSelectedFolders||state.draftFolders||[]).map(folder),sp=info.spaceId?space(info.spaceId):null
        if(sp)for(const item of sp.folders)if(!selected.includes(item.path))selected.push(folder(item.path))
        const cwd=selected[0]||path.join(root,'tasks',crypto.randomUUID());fs.mkdirSync(cwd,{recursive:true})
        const id=await runner.start({...workspace.integrations?.cliOptions(),...info,...typeof info.extendedThinkingEnabled==='boolean'&&{maxThinkingTokens:info.extendedThinkingEnabled?16000:0},cwd,additionalDirectories:[...new Set([...selected,...(info.additionalDirectories||[])].map(folder))],message:undefined})
        const addendum=[info.systemPrompt,...(info.systemPromptRendererAppends||[]),sp?.instructions,state.memories.global?.content,`You are running locally through Claude Code on the user's host, without a separate VM. Deliver output files in ${cwd}. User-selected folders: ${selected.join(', ')||cwd}.`].filter(Boolean).join('\n\n')
        workspace.patchSession(id,{sessionType:'cowork',hostLoopMode:true,...typeof info.extendedThinkingEnabled==='boolean'&&{extendedThinkingEnabled:info.extendedThinkingEnabled,maxThinkingTokens:info.extendedThinkingEnabled?16000:0},userSelectedFolders:selected,userSelectedProjectUuids:info.userSelectedProjectUuids||[],spaceId:info.spaceId,initialMessage:info.message||'',initializationStatus:{step:'ready',message:'Local Claude Code is ready',isComplete:true},folderExists:true,systemPromptAddendum:addendum,scheduledTaskId:info.scheduledTaskId})
        emit({suffix:'LocalAgentModeSessions_$_onEvent',args:[{type:'start',sessionId:id,session:session(id)}]})
        if(info.message)await runner.send(id,info.message,{uuid:info.messageUuid,content:workspace.integrations?.messageContent(info.message,info.images,[...(info.userSelectedFiles||[]),...(info.fileAttachments||[])],info.trailingContentBlocks,id)||info.message})
        return {sessionId:id}
      }
      if(method==='getAll')return copy(sessions())
      if(method==='getSession')return copy(sessions().find(row=>row.sessionId===args[0])||null)
      if(method==='getSessionMissReason')return sessions().some(row=>row.sessionId===args[0])?null:'not_found'
      if(method==='getTranscript'||method==='getTranscriptRead'){session(args[0]);let rows=workspace.dataset.transcripts[args[0]]||[];if(args[1]?.types)rows=rows.filter(row=>args[1].types.includes(row.type));if(args[1]?.limit)rows=rows.slice(-args[1].limit);return method==='getTranscriptRead'?{messages:copy(rows)}:copy(rows)}
      if(method==='sendMessage'){const row=session(args[0]);const files=(args[3]||[]).map(file=>within(file,[row.cwd,...row.userSelectedFolders]));await runner.send(args[0],args[1]+(files.length?'\n\nAttached local files (use Read):\n'+files.join('\n'):''),{uuid:args[4],content:workspace.integrations?.messageContent(args[1],args[2],[...files,...(args[6]||[])],[...(args[7]||[]),...(args[13]||[])],args[0])});return {dispatched:true}}
      if(method==='respondToToolPermission')return runner.respond(...args)
      if(method==='stop'){session(args[0]);return runner.stop(args[0])}
      if(method==='setExtendedThinking') {
        const row=session(args[0]),enabled=args[1];if(typeof enabled!=='boolean')throw Error('Extended thinking must be enabled or disabled')
        const maxThinkingTokens=enabled?16000:0
        if(runner?.processes?.has(row.sessionId)) {
          const response=await runner.control(row.sessionId,{subtype:'set_max_thinking_tokens',max_thinking_tokens:maxThinkingTokens})
          if(response===false||response?.error||response?.supported===false||response?.success===false||response?.unsupported===true)throw Error(response.error||'The active Claude Code provider does not support extended thinking changes')
        }
        workspace.patchSession(row.sessionId,{extendedThinkingEnabled:enabled,maxThinkingTokens});return
      }
      if(['setModel','setEffort','setPermissionMode'].includes(method)){session(args[0]);workspace.patchSession(args[0],{[{setModel:'model',setEffort:'effortLevel',setPermissionMode:'permissionMode',setExtendedThinking:'extendedThinkingEnabled'}[method]]:args[1]});return true}
      if(method==='updateSession'){session(args[0]);const patch={};for(const key of ['title','isStarred','spaceId'])if(key in args[1])patch[key]=args[1][key];workspace.patchSession(args[0],patch);return}
      if(method==='archive'){session(args[0]);runner?.stop(args[0]);workspace.patchSession(args[0],{isArchived:true});return}
      if(method==='delete'){session(args[0]);runner?.stop(args[0]);return workspace.ipc('reference_$_LocalSessions_$_delete',args)}
      if(method==='searchSessions'){const query=String(args[0]).toLowerCase();return copy(sessions().filter(row=>`${row.title} ${row.initialMessage}`.toLowerCase().includes(query)))}
      if(method==='getSessionsForScheduledTask')return copy(sessions().filter(row=>row.scheduledTaskId===args[0]))
      if(method==='getDefaultWorkspaceFolders')return copy(state.draftFolders)
      if(method==='setDraftSessionFolders'){state.draftFolders=args[0].map(folder);save();return}
      if(method==='addTrustedFolder'){const value=folder(args[0]);if(!state.folders.includes(value))state.folders.push(value);save();return}
      if(method==='browseAndAddTrustedFolder'){const picked=await pickFolder();if(!picked)return 'cancelled';await ipc(service,'addTrustedFolder',[picked]);return 'added'}
      if(method==='browseAndGrantRemoteSessionFolder'){const picked=await pickFolder();if(!picked)return {ok:false,error:'Folder selection cancelled'};return ipc(service,'addFolderToSession',[args[0],picked])}
      if(method==='removeTrustedFolder'){state.folders=state.folders.filter(row=>row!==path.resolve(args[0]));save();return}
      if(method==='isFolderTrusted')return state.folders.includes(folder(args[0]))
      if(['addFolderToSession','grantRemoteSessionFolder'].includes(method)){const row=session(args[0]),value=folder(args[1]);workspace.patchSession(row.sessionId,{userSelectedFolders:[...new Set([...row.userSelectedFolders,value])],additionalDirectories:[...new Set([...(row.additionalDirectories||[]),value])]});return {ok:true,folderPath:value}}
      if(method==='grantRemoteSessionFolders'){for(const value of args[1])await ipc(service,'addFolderToSession',[args[0],value]);return {granted:args[1],addedDirectoryMountPaths:args[1],rejected:[]}}
      if(method==='clearRemoteSessionFolderGrants'){session(args[0]);workspace.patchSession(args[0],{userSelectedFolders:[]});return}
      if(method==='openOutputsDir'){open({type:'folder',path:session(args[0]).cwd});return}
      if(method==='readOpenedFiles')return args[0].map(file=>readFile(file,state.folders))
      if(method==='getSessionsBridgeEnabled'||method==='getBridgeConsent')return false
      if(method==='getSupportedCommands')return []
      if(method==='setFocusedSession'||method==='signalSessionIntent')return
      if(method==='requestFolderTccAccess')return {status:'not_required'}
      throw Error(`Local Cowork does not implement ${method}; native VM, recording, and cloud bridge services are unavailable`)
    }
    if(service==='CoworkMemory') {
      const key=method.includes('Global')?'global':args[0]
      if(!['listAccountMemories','resetMemories'].includes(method)&&(typeof key!=='string'||key.length>512))throw Error('Invalid memory path')
      if(method==='readGlobalMemory')return state.memories.global?.content||null
      if(method==='readAccountMemory')return copy(state.memories[key]||null)
      if(method==='listAccountMemories')return Object.values(state.memories).filter(row=>row.path!=='global').map(row=>args[0]?copy(row):{path:row.path,updatedAt:row.updatedAt})
      if(method==='writeGlobalMemory'||method==='writeAccountMemory'){const content=method==='writeGlobalMemory'?args[0]:args[1];if(typeof content!=='string'||Buffer.byteLength(content)>1024*1024)throw Error('Memory must be text below 1 MiB');state.memories[key]={path:key,content,updatedAt:new Date().toISOString()};save();return true}
      if(method==='deleteAccountMemory'){delete state.memories[key];save();return true}
      if(method==='resetMemories'){state.memories={};save();return true}
    }
    if(service==='CoworkSpaces') {
      if(method==='getAllSpaces')return copy(state.spaces)
      if(method==='getSpacesStoreState')return {state:'loaded'}
      if(method==='getSpace')return copy(state.spaces.find(row=>row.id===args[0])||null)
      if(method==='createSpace'){if(!args[0]?.name?.trim())throw Error('Space name required');const row={id:crypto.randomUUID(),name:args[0].name,description:args[0].description||'',instructions:args[0].instructions||'',origin:'local',folders:[],projects:[],links:[],createdAt:Date.now(),updatedAt:Date.now()};state.spaces.push(row);return spaceChanged(row,'created')}
      if(method==='deleteSpace'){const row=space(args[0]);state.spaces=state.spaces.filter(row=>row.id!==args[0]);spaceChanged(row,'deleted');return true}
      if(method==='getRemoteSessionSpaces')return copy(state.remoteSpaces)
      if(method==='setRemoteSessionSpace'){state.remoteSpaces=state.remoteSpaces.filter(row=>row.sessionId!==args[0].sessionId);state.remoteSpaces.push(copy(args[0]));save();return true}
      if(method==='removeRemoteSessionSpace'){state.remoteSpaces=state.remoteSpaces.filter(row=>row.sessionId!==args[0]);save();return true}
      const row=space(args[0])
      if(method==='updateSpace'){for(const key of ['name','description','instructions','autoMountFolders'])if(key in args[1])row[key]=args[1][key];return spaceChanged(row)}
      if(method==='addFolderToSpace'){const value=folder(args[1]);if(!row.folders.some(item=>item.path===value))row.folders.push({path:value});return spaceChanged(row)}
      if(method==='removeFolderFromSpace'){row.folders=row.folders.filter(item=>item.path!==path.resolve(args[1]));return spaceChanged(row)}
      if(method==='addProjectToSpace'){if(!row.projects.some(item=>item.uuid===args[1]))row.projects.push({uuid:args[1]});return spaceChanged(row)}
      if(method==='removeProjectFromSpace'){row.projects=row.projects.filter(item=>item.uuid!==args[1]);return spaceChanged(row)}
      if(method==='addLinkToSpace'){const url=new URL(args[1].url);if(!['https:','http:'].includes(url.protocol))throw Error('Link must use HTTP');if(!row.links.some(item=>item.url===args[1].url))row.links.push(copy(args[1]));return spaceChanged(row)}
      if(method==='removeLinkFromSpace'){row.links=row.links.filter(item=>item.url!==args[1]);return spaceChanged(row)}
      if(method==='listFolderContents'){const target=within(args[1],row.folders.map(item=>item.path));return fs.readdirSync(target,{withFileTypes:true}).map(item=>({name:item.name,path:path.join(target,item.name),isDirectory:item.isDirectory()}))}
      if(method==='readFileContents')return readFile(args[1],row.folders.map(item=>item.path))
      if(method==='openFile'){open({type:'file',path:within(args[1],row.folders.map(item=>item.path))});return true}
      if(method==='getSpaceMemorySummary')return {files:0,truncated:false}
      throw Error(`Local Cowork Spaces does not implement ${method}`)
    }
    if(service==='CoworkArtifacts') {
      if(method==='getAllArtifacts')return copy(state.artifacts)
      if(method==='isSharingEnabled'||method==='isAutoPublishEnabled')return false
      if(method==='hideArtifact'){emit({suffix:'reference_$_closePreview',args:[]});return true}
      const row=artifact(args[0])
      if(method==='getArtifactMetadata')return {updatedAt:row.updatedAt}
      if(method==='getArtifactHtml')return fs.readFileSync(path.join(root,'artifacts',row.id,(row.versions.at(-1)||1)+'.html'),'utf8')
      if(method==='getArtifactThumbnail')return null
      if(method==='showArtifact'){const version=args[2]||row.versions.at(-1);if(!row.versions.includes(version))throw Error('Artifact version not found');open({type:'artifact',id:row.id,path:path.join(root,'artifacts',row.id,version+'.html')});return version}
      if(method==='setArtifactName'){row.name=args[1];row.updatedAt=Date.now();save();return true}
      if(method==='setArtifactStarred'){row.isStarred=!!args[1];save();return true}
      if(method==='restoreArtifactVersion'){if(!row.versions.includes(args[1]))throw Error('Artifact version not found');const latest=(row.versions.at(-1)||0)+1;fs.copyFileSync(path.join(root,'artifacts',row.id,args[1]+'.html'),path.join(root,'artifacts',row.id,latest+'.html'));row.versions.push(latest);row.contentHash=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'artifacts',row.id,latest+'.html'))).digest('hex');row.updatedAt=Date.now();save();return true}
      if(method==='deleteArtifact'){state.artifacts=state.artifacts.filter(item=>item.id!==row.id);fs.rmSync(path.join(root,'artifacts',row.id),{recursive:true,force:true});save();return true}
      throw Error(`Local artifacts do not implement ${method}`)
    }
    if(service==='CoworkFilePreview') {
      if(method==='isEnabled'||method==='isEpitaxyPreviewEnabled')return nativePreview
      if(method==='isOpenInDefaultAppEnabled')return false
      if(method==='isVmReady')return false
      if(method==='vmReadiness')return 'unavailable'
      if(method==='show'){const row=session(args[0]);let value=args[1];if(typeof value!=='string')throw Error('Preview path must be a string');if(!fs.existsSync(value)){try{value=decodeURIComponent(value)}catch{throw Error('Malformed encoded preview path')}}const file=within(value,[row.cwd,...row.userSelectedFolders]);if(!args[2]||(args[2].x>=0&&args[2].width>1&&args[2].height>1))open({type:'file',path:file,bounds:args[2],consumerId:args[3]});return {ok:true,loadSeq:++previewSeq}}
      if(method==='hide'){emit({suffix:'reference_$_closePreview',args:[]});return true}
      if(method==='parkAndCapture')return null
      if(method==='whenContentReady')return args[0]===previewSeq?{ready:true,signal:'local-file'}:{ready:false,reason:'Preview was superseded'}
    }
    if(service==='CoworkStorage') {
      if(method==='getCounts')return {count:sessions().length,chatCount:0,stale:[7,30,90].map(olderThanDays=>({olderThanDays,count:sessions().filter(row=>Date.now()-(row.lastActivityAt||row.createdAt)>olderThanDays*86400000).length}))}
      if(method==='getUsage') {
        const rows=sessions(),transcriptsBytes=rows.reduce((sum,row)=>sum+Buffer.byteLength(JSON.stringify(workspace.dataset.transcripts[row.sessionId]||[])),0)
        let generatedFilesBytes=0;const visited=new Set()
        for(const row of state.artifacts)for(const version of row.versions){const file=path.join(root,'artifacts',row.id,version+'.html');if(!visited.has(file)&&fs.existsSync(file)){visited.add(file);generatedFilesBytes+=fs.statSync(file).size}}
        const otherBytes=fs.existsSync(stateFile)?fs.statSync(stateFile).size:0
        return {computedAt:Date.now(),totalBytes:transcriptsBytes+generatedFilesBytes+otherBytes,conversations:{count:rows.length,chatCount:0,starredCount:rows.filter(row=>row.isStarred).length,transcriptsBytes,attachmentsBytes:0,attachmentsLinkedBytes:0,generatedFilesBytes,pluginCopiesBytes:0,otherBytes:0,stale:[]},shared:{pluginsBytes:0,skillsBytes:0},otherBytes,incomplete:false}
      }
      if(method==='previewCleanup') {
        const olderThanDays=Number(args[0]?.olderThanDays??args[0]);if(!Number.isFinite(olderThanDays)||olderThanDays<1)throw Error('Cleanup age must be at least one day')
        const rows=sessions().filter(row=>!row.isStarred&&!row.isRunning&&Date.now()-(row.lastActivityAt||row.createdAt)>olderThanDays*86400000),token=crypto.randomUUID()
        cleanups.set(token,{ids:rows.map(row=>row.sessionId),expiresAt:Date.now()+300000})
        return {preview:{token,olderThanDays,count:rows.length,chatCount:0,bytes:rows.reduce((sum,row)=>sum+Buffer.byteLength(JSON.stringify(workspace.dataset.transcripts[row.sessionId]||[])),0),withCloudCopyCount:0,examples:rows.slice(0,5).map(row=>row.title||row.sessionId),unverifiedCount:0}}
      }
      if(method==='cancelCleanup'){cleanups.clear();return}
      if(method==='runCleanup') {
        const preview=cleanups.get(args[0]);cleanups.delete(args[0]);if(!preview||preview.expiresAt<Date.now())throw Error('Cleanup preview expired; preview again before deleting')
        let deletedCount=0,skippedCount=0,failedCount=0
        for(const id of preview.ids){const row=sessions().find(row=>row.sessionId===id);if(!row||row.isRunning||row.isStarred){skippedCount++;continue}try{workspace.ipc('reference_$_LocalSessions_$_delete',[id]);deletedCount++}catch{failedCount++}emit({suffix:'CoworkStorage_$_cleanupProgress',args:[deletedCount+skippedCount+failedCount,preview.ids.length]})}
        return {deletedCount,skippedCount,failedCount,cancelled:false}
      }
      if(method==='reveal'){open({type:'folder',path:root});return}
      if(['exportTask','exportProject','exportAll'].includes(method)){const rows=method==='exportAll'?sessions():sessions().filter(row=>method==='exportTask'?row.sessionId===args[0]:row.spaceId===args[0]);const target=path.join(root,'exports',Date.now()+'-'+crypto.randomUUID()+'.json');fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,JSON.stringify({sessions:rows,transcripts:Object.fromEntries(rows.map(row=>[row.sessionId,workspace.dataset.transcripts[row.sessionId]||[]]))},null,2),{mode:0o600});open({type:'file',path:target});return {status:'saved'}}
      throw Error(`Local Cowork storage does not implement ${method}`)
    }
    return undefined
  }
  return {ipc,forward,registerArtifact,state,root,handles:service=>['ComputerUseLivePreview','ClaudeVM','LocalAgentModeSessions','CoworkSpaces','CoworkMemory','CoworkArtifacts','CoworkFilePreview','CoworkStorage'].includes(service)}
}
module.exports={createCowork}
