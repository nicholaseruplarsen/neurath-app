const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto')
const { createAdapter } = require('./adapter.cjs')
const {selectedHistory,contextSeed}=require('./chat-context.cjs')
// Mutations belong to this workspace, never to the imported Claude profile.
function createWorkspace({dataset:input={},stateFile,emit=()=>{},backend,folder,buildProps,runnerOptions={},referenceRoot}={}) {
  const dataset=structuredClone(input)
  let sourceIds=Object.fromEntries(['sessions','chats','projects','channels','remoteSessions'].map(kind=>[kind,new Set((input[kind]||[]).map(row=>row.sessionId||row.uuid||row.id))])),sourceTranscriptIds=Object.fromEntries(['transcripts','hubTranscripts','remoteTranscripts'].map(kind=>[kind,new Set(Object.keys(input[kind]||{}))])),pendingSourceUpdate
  for(const key of ['sessions','chats','projects','channels','remoteSessions'])dataset[key]??=[]
  for(const key of ['transcripts','hubTranscripts','remoteTranscripts','preferences'])dataset[key]??={}
  let state=stateFile&&fs.existsSync(stateFile)?JSON.parse(fs.readFileSync(stateFile,'utf8')):{version:1,records:{},deleted:{},preferences:{},channelConfig:{},threads:{}}
  if(state.version!==1)throw Error('Unsupported workspace state version')
  const sidebarImported=require('./sidebar-state.cjs').syncImportedSidebarRecords(state,dataset)
  for(const key of ['sessions','chats','projects','channels']) {
    const map=new Map(dataset[key].map(row=>[row.sessionId||row.uuid||row.id,row]))
    for(const [id,row] of Object.entries(state.records[key]||{}))map.set(id,row)
    for(const id of state.deleted[key]||[])map.delete(id)
    dataset[key]=[...map.values()]
  }
  for(const key of ['transcripts','hubTranscripts'])Object.assign(dataset[key],state.records[key]||{})
  Object.assign(dataset.preferences,state.preferences)
  const persist=()=>{
    if(!stateFile)return
    fs.mkdirSync(path.dirname(stateFile),{recursive:true})
    const temporary=stateFile+'.'+crypto.randomUUID()+'.tmp'
    fs.writeFileSync(temporary,JSON.stringify(state),{mode:0o600});fs.renameSync(temporary,stateFile)
  }
  if(sidebarImported)persist()
  function save(kind,id,row){state.records[kind]??={};const saved=structuredClone(row);if(kind==='sessions'&&saved.mcpConfig?.mcpServers?.native_computer)delete saved.mcpConfig.mcpServers.native_computer;state.records[kind][id]=saved;persist()}
  function remove(kind,id){dataset[kind]=dataset[kind].filter(row=>(row.sessionId||row.uuid||row.id)!==id);delete state.records[kind]?.[id];state.deleted[kind]??=[];if(!state.deleted[kind].includes(id))state.deleted[kind].push(id);persist()}
  const iso=()=>new Date().toISOString()
  const uuid=()=>crypto.randomUUID()
  const announce=session=>event({type:'session_updated',sessionId:session.sessionId,session})
  function local(id){const session=dataset.sessions.find(row=>row.sessionId===id);if(!session)throw Error('Session is not in this workspace');return session}
  function patchSession(id,patch){const session=local(id);Object.assign(session,patch);save('sessions',id,session);announce(session);return session}
  function requireString(value,name){if(typeof value!=='string'||!value.trim())throw Error(`${name} must be a nonempty string`);return value}
  let runner,terminals,projects,integrations,cowork,sideChats,services,routines
  const listeners=new Set()
  const event=payload=>{emit({suffix:'LocalSessions_$_onEvent',args:[payload]});for(const listener of listeners)listener(payload);projects?.onEvent(payload);cowork?.forward(payload);if(pendingSourceUpdate&&!dataset.sessions.some(s=>s.isRunning||s.turnRunning)){emit({suffix:'Reference_$_sourceUpdated',args:[{...pendingSourceUpdate,busy:false}]});pendingSourceUpdate=undefined}}
  function addSession(session){dataset.sessions.push(session);dataset.transcripts[session.sessionId]=[];save('sessions',session.sessionId,session);save('transcripts',session.sessionId,[]);event({type:'start',sessionId:session.sessionId,session})}
  function append(id,row){const rows=dataset.transcripts[id]??=[];if(row.uuid&&rows.some(item=>item.uuid===row.uuid))return;rows.push(row);save('transcripts',id,rows);event({type:'message',sessionId:id,message:row})}
  function ipc(channel,args,adapter) {
    const parts=channel.split('_$_'),method=parts.at(-1),service=parts.at(-2)
    const serviceResult=services?.ipc?.(service,method,args);if(serviceResult?.handled)return serviceResult.value
    const routineResult=routines?.ipc(service,method,args);if(routineResult?.handled)return routineResult.value
    if(service==='LocalAgentModeSessions'&&method==='sessionsBridgeStatus_$store$_getStateSync')return {conflict:false,dispatchAgentName:null,remoteOrchestratorMode:false}
    if(service==='LocalAgentModeSessions'&&method==='interactiveAuth_$store$_getStateSync')return null
    if(service==='ClaudeVM'&&method==='apiReachability_$store$_getStateSync')return {reachability:'unknown',willTryRecover:false}
    if(service==='ClaudeVM'&&method==='hostIPv6Notice_$store$_getStateSync')return 'none'
    const integrationResult=integrations?.ipc(channel,args);if(integrationResult?.handled){if(service==='LocalSessions'&&['setMcpServers','replaceRemoteMcpServers','replaceEnabledMcpTools'].includes(method))patchSession(args[0],{mcpConfig:undefined,disallowedTools:undefined,...integrations.cliOptions(args[0])});return integrationResult.value}
    if(cowork?.handles(service))return cowork.ipc(service,method,args)
    if(service==='AppPreferences') {
      if(method==='getPreferences')return {...dataset.preferences}
      if(method==='setPreference') {requireString(args[0],'Preference key');dataset.preferences[args[0]]=args[1];state.preferences[args[0]]=args[1];persist();emit({suffix:'AppPreferences_$_preferencesChanged',args:[{...dataset.preferences}]});return {...dataset.preferences}}
    }
    if(runner&&service==='LocalAgentModeSessions'&&method==='respondToToolPermission')return runner.respond(...args)
    if(service==='LocalSessionPresets'){const {mergeNativePresets}=require('./session-presets.cjs'),account=typeof args[0]==='string'?args[0]:args[0]?.accountUuid||dataset.accountUuid||'local';state.sessionPresetsByAccount??={};if(!state.sessionPresetsByAccount[account])state.sessionPresetsByAccount[account]=mergeNativePresets(state.sessionPresets,account===dataset.accountUuid&&dataset.sessionPresets||{presets:[],builtIns:{},seededFromDraft:false});if(method==='load')return structuredClone(state.sessionPresetsByAccount[account]);if(method==='replaceAll'){const value=args[1];if(!value||!Array.isArray(value.presets)||!value.builtIns||typeof value.builtIns!=='object')throw Error('Preset file must contain presets and builtIns');state.sessionPresetsByAccount[account]=structuredClone(value);persist();return null}if(method==='save'){if(!Array.isArray(args[0]))throw Error('Presets must be a list');state.sessionPresets=structuredClone(args[0]);persist();return null}}
    if(service==='LocalSessions') {
      if(method==='getSessionList')return {sessions:dataset.sessions.filter(s=>!s.referenceHidden&&s.sessionType!=='cowork'),loadGeneration:state.sourceGeneration||1,archivedPending:false}
      if(sideChats&&method==='startSideChat')return sideChats.start(args[0])
      if(sideChats&&method==='sendSideChatMessage')return sideChats.send(...args)
      if(sideChats&&method==='stopSideChat')return sideChats.stop(args[0])
      if(sideChats&&method==='interruptSideChat')return sideChats.interrupt(args[0])
      if(method==='checkTrust'){const cwd=path.resolve(args[0]);return {trusted:cwd===folder||(state.trustedFolders||[]).includes(cwd),sources:[],hasDangerousFeatures:false}}
      if(method==='checkStoredTrust')return (state.trustedFolders||[]).includes(path.resolve(args[0]))
      if(method==='saveTrust'){const cwd=path.resolve(args[0]);if(!fs.statSync(cwd).isDirectory())throw Error('Folder is unavailable');state.trustedFolders??=[];if(!state.trustedFolders.includes(cwd))state.trustedFolders.push(cwd);persist();return null}

      if(terminals&&method==='startShellPty')return terminals.start(...args)
      if(terminals&&method==='writeShellPty')return terminals.write(...args)
      if(terminals&&method==='resizeShellPty')return terminals.resize(...args)
      if(terminals&&method==='stopShellPty')return terminals.stop(...args)
      if(terminals&&method==='getBusyShellPtyKeys')return [...terminals.terminals].filter(([,record])=>record.busy).map(([key])=>key)
      if(runner&&method==='respondToToolPermission')return runner.respond(...args)
      if(runner&&method==='start'&&args[0]?.scheduledTaskId)return routines.run(args[0].scheduledTaskId,{manual:args[0].scheduledTaskManualStart!==false,text:args[0].message}).then(({sessionId})=>({sessionId}))
      if(runner&&method==='start')return runner.start({...integrations?.cliOptions(),...args[0]}).then(sessionId=>({sessionId}))
      if(runner&&method==='sendMessage'){const s=local(args[0]);if(!s.strictMcpConfig)patchSession(args[0],{mcpConfig:undefined,disallowedTools:undefined,...integrations?.cliOptions(args[0])});return runner.send(args[0],args[1],{uuid:args[7]||args[2]?.uuid,content:integrations?.messageContent(args[1],Array.isArray(args[2])?args[2]:[],args[4],args[13],args[0])})}
      if(runner&&method==='stop')return runner.stop(args[0])
      if(runner&&method==='interrupt')return runner.interrupt(args[0])
      if(method==='getContextUsage'||method==='getContextUsageSummary'){if(!runner?.processes.has(args[0]))return null;return runner.control(args[0],{subtype:'get_context_usage',...method==='getContextUsageSummary'&&{detail:'summary'}})}
      if(runner&&method==='getTaskOutput')return runner.control(args[0],{subtype:'get_task_output',task_id:args[1]})
      if(runner&&method==='applyFlagSettings')return runner.control(args[0],{subtype:'apply_flag_settings',settings:args[1]})
      if(runner&&method==='setFastMode'){const id=args[0],fastMode=!!args[1];if(!runner.processes.has(id)){patchSession(id,{fastMode});return 'first_start'}return runner.control(id,{subtype:'apply_flag_settings',settings:{fastMode}}).then(()=>{patchSession(id,{fastMode});return 'applied'})}
      if(method==='listCliSessions')return []
      if(method==='setPermissionMode'){if(!['default','acceptEdits','plan','auto'].includes(args[1]))throw Error('This permission mode is unavailable in the local backend');patchSession(args[0],{permissionMode:args[1]});return true}

      if(method==='updateSession'&&args[0]==='local_star-sync-notice'){dataset.preferences.starSyncNoticeDismissed=true;state.preferences.starSyncNoticeDismissed=true;persist();return null}
      if(method==='updateSession') {
        const patch=args[1]||{},allowed={}
        for(const key of ['title','color','isStarred'])if(key in patch)allowed[key]=patch[key]
        return patchSession(args[0],allowed)
      }
      if(method==='setModel')return patchSession(args[0],{model:requireString(args[1],'Model')})
      if(method==='setEffort')return patchSession(args[0],{effort:args[1]||'high',effortLevel:args[1]||'high'})
      if(method==='archive'||method==='unarchive')return patchSession(args[0],{isArchived:method==='archive'})
      if(method==='detachFromParent')return patchSession(args[0],{lineageDetached:true})
      if(method==='delete') {
        const session=local(args[0]);if(session.isRunning)throw Error('Stop this session before deleting it')
        event({type:'deleted',sessionId:args[0]});remove('sessions',args[0]);delete dataset.transcripts[args[0]];delete state.records.transcripts?.[args[0]];persist();return null
      }
      if(method==='forkSession') {
        const parent=local(args[0]),rows=dataset.transcripts[args[0]]||[]
        if(parent.isRunning)throw Error('Forking a running session requires the execution backend')
        const at=args[1],index=at?rows.findIndex(row=>row.uuid===at):rows.length-1
        if(at&&index<0)throw Error('Fork point is not present in the cached transcript')
        const id='local_'+uuid(),now=Date.now()
        const child={...parent,sessionId:id,cliSessionId:undefined,executionSessionId:undefined,executionStarted:false,forkSourceCliSessionId:parent.executionSessionId||parent.cliSessionId,title:parent.title+' (fork)',isRunning:false,isArchived:false,createdAt:now,lastActivityAt:now,forkedFromSessionId:parent.sessionId,forkedAtMessageUuid:at,lineage:{sessionId:parent.sessionId,kind:'fork',initiator:'user',...(at&&{atMessageUuid:at})}}
        dataset.sessions.push(child);dataset.transcripts[id]=structuredClone(rows.slice(0,index+1));save('sessions',id,child);save('transcripts',id,dataset.transcripts[id]);announce(child);return {sessionId:id}
      }
      if(method==='readTranscript')return JSON.stringify(dataset.transcripts[args[0]]||[])
      if(method==='searchSessions') {const query=String(args[0]||'').toLowerCase();return dataset.sessions.filter(row=>(row.title||'').toLowerCase().includes(query))}
    }
    // Recreate projections after mutations so deleted/renamed objects cannot survive in stale adapters.
    return createAdapter({root:referenceRoot,dataset,buildProps,localBackend:backend==='claude-code'}).ipc(channel,args)
  }
  function api(pathname,method='GET',body={},adapter,query=new URLSearchParams()) {
    const routineResult=routines?.api(pathname,method,body,query);if(routineResult!==undefined)return routineResult
    const serviceResult=services?.api(pathname,method,body);if(serviceResult)return serviceResult
    const projectResult=projects?.api(pathname,method,body,query);if(projectResult!==undefined)return projectResult
    const integrationResult=integrations?.api(pathname,method,body);if(integrationResult)return integrationResult
    if(runner&&method==='POST'&&/\/chat_conversations\/[^/]+\/completion$/.test(pathname))return completeChat(pathname.split('/').at(-2),body)
    const fresh=()=>createAdapter({root:referenceRoot,dataset,buildProps,localBackend:backend==='claude-code'}).api(pathname,method)
    const ok=value=>({status:200,body:value})
    const fail=(status,message)=>({status,body:{error:{type:'local_workspace_error',message}}})
    const channel=pathname.match(/^\/v1\/code\/channels(?:\/([^/]+)(?:\/(.*))?)?$/)
    if(channel) {
      const id=channel[1],suffix=channel[2]
      if(!id&&method==='POST') {
        requireString(body.name,'Project name');const row={id:'chan_'+uuid().replaceAll('-',''),name:body.name,created_at:iso(),visibility:body.visibility||'private',created_by_account_id:dataset.accountUuid,caller_relations:['owner','member'],icon:body.icon,color:body.color}
        dataset.channels.push(row);save('channels',row.id,row);if(projects)return projects.overview(row.id).then(()=>ok({channel:row}));return ok({channel:row})
      }
      if(id) {
        const row=dataset.channels.find(row=>row.id===id);if(!row)return fail(404,'Project is not in this workspace')
        if(!suffix) {
          if(method==='GET')return ok({channel:row})
          if(method==='PATCH') {for(const key of ['name','icon','color','archived_at','disabled_at'])if(key in body)row[key]=body[key];save('channels',id,row);return ok({channel:row})}
          if(method==='DELETE'){remove('channels',id);return {status:204}}
        }
        if(suffix==='config') {
          if(method==='GET')return ok(state.channelConfig[id]||{default_source_urls:[],system_prompt_addendum:''})
          if(method==='PATCH') {state.channelConfig[id]??={};for(const [key,value] of Object.entries(body)){if(key.startsWith('clear_')){if(value)delete state.channelConfig[id][key.slice(6)]}else state.channelConfig[id][key]=value}persist();return ok(state.channelConfig[id])}
        }
        if(suffix?.startsWith('threads/')&&method==='PATCH') {
          const threadId=suffix.slice('threads/'.length);state.threads[id]??={};state.threads[id][threadId]??={id:threadId}
          for(const key of ['resolved','display_name'])if(key in body)state.threads[id][threadId][key]=body[key]
          persist();return ok(state.threads[id][threadId])
        }
      }
    }
    const project=pathname.match(/^\/(?:edge-)?api\/organizations\/[^/]+\/projects(?:\/([^/]+)(?:\/(.*))?)?$/)
    if(project&&method!=='GET') {
      const id=project[1]
      if(!id&&method==='POST') {requireString(body.name,'Project name');const row={uuid:uuid(),name:body.name,description:body.description||'',prompt_template:body.prompt_template||'',created_at:iso(),updated_at:iso(),creator:{uuid:dataset.accountUuid,full_name:dataset.accountName||'Local user'}};dataset.projects.push(row);save('projects',row.uuid,row);return ok(row)}
      const row=dataset.projects.find(row=>row.uuid===id);if(!row)return fail(404,'Project is not in this workspace')
      if(!project[2]&&(method==='PUT'||method==='PATCH')){for(const key of ['name','description','prompt_template','is_starred','is_archived'])if(key in body)row[key]=body[key];row.updated_at=iso();save('projects',id,row);return ok(row)}
      if(!project[2]&&method==='DELETE'){remove('projects',id);return {status:204}}
    }
    const chat=pathname.match(/^\/(?:edge-)?api\/organizations\/[^/]+\/chat_conversations(?:\/([^/]+)(?:\/(.*))?)?$/)
    if(chat&&method!=='GET') {
      const id=chat[1]
      if(!id&&method==='POST'){const row={uuid:body.uuid||uuid(),name:body.name||'',created_at:iso(),updated_at:iso(),model:body.model,settings:{},project:body.project_uuid||null};dataset.chats.push(row);dataset.hubTranscripts[row.uuid]=[];save('chats',row.uuid,row);save('hubTranscripts',row.uuid,[]);return {status:201,body:row}}
      const row=dataset.chats.find(row=>row.uuid===id);if(!row)return fail(404,'Conversation is not in this workspace')
      if((!chat[2]||chat[2]==='rename')&&(method==='PUT'||method==='PATCH'||method==='POST')) {for(const key of ['name','is_starred','project_uuid'])if(key in body){if(key==='project_uuid')row.project=body[key];else row[key]=body[key]}row.updated_at=iso();save('chats',id,row);return ok(row)}
      if(!chat[2]&&method==='DELETE'){remove('chats',id);delete dataset.hubTranscripts[id];save('hubTranscripts',id,[]);return {status:204}}
    }
    if(pathname==='/api/account/settings'&&method==='GET')return ok({...createAdapter({root:referenceRoot,dataset,buildProps,localBackend:backend==='claude-code'}).api(pathname).body,...dataset.preferences.accountSettings})
    if(pathname==='/api/account/settings'&&['PUT','PATCH'].includes(method)){dataset.preferences.accountSettings={...dataset.preferences.accountSettings,...body};state.preferences.accountSettings=dataset.preferences.accountSettings;persist();return ok(dataset.preferences.accountSettings)}
    return fresh()
  }
  function completeChat(id,body) {
    let chat=dataset.chats.find(row=>row.uuid===id)
    if(!chat&&body.create_conversation_params){const create=body.create_conversation_params;chat={uuid:id,name:create.name||'',model:body.model,project:create.project_uuid||null,created_at:iso(),updated_at:iso(),settings:{}};dataset.chats.push(chat);dataset.hubTranscripts[id]=[];save('chats',id,chat)}
    if(!chat)throw Error('Conversation is not in this workspace')
    const prompt=typeof body.prompt==='string'?body.prompt:body.prompt?.map(row=>row.text||'').join('\n')
    requireString(prompt,'Prompt')
    const attached=[...(body.attachments||[]),...(body.files||[])]
    const messageContent=integrations?.messageContent(prompt,[],attached)||prompt
    let session=chat.localExecutionId&&dataset.sessions.find(row=>row.sessionId===chat.localExecutionId)
    if(!session){
      const project=dataset.projects.find(row=>row.uuid===(chat.project?.uuid||chat.project))
      session={sessionId:'local_'+uuid(),referenceHidden:true,cwd:folder,originCwd:folder,title:chat.name||prompt.slice(0,80),model:body.model||chat.model||'sonnet',permissionMode:'default',tools:[],...integrations?.cliOptions(),systemPromptAddendum:[project?.prompt_template,integrations?.projectContext(project?.uuid)].filter(Boolean).join('\n\n'),isRunning:false,createdAt:Date.now(),lastActivityAt:Date.now()}
      addSession(session);chat.localExecutionId=session.sessionId;save('chats',id,chat)
    }
    const history=selectedHistory(dataset.hubTranscripts[id]||[],body.parent_message_uuid||chat.current_leaf_message_uuid)
    const selectedParent=history.at(-1)?.uuid||'00000000-0000-0000-0000-000000000000'
    if(session.contextLeaf&&session.contextLeaf!==selectedParent){
      if(session.turnRunning)throw Object.assign(Error('A turn is already running in this conversation'),{status:409})
      session={...session,sessionId:'local_'+uuid(),executionSessionId:undefined,executionStarted:false,contextSeeded:false,contextSeed:contextSeed(history),contextLeaf:selectedParent}
      addSession(session);chat.localExecutionId=session.sessionId;save('chats',id,chat)
    } else if(!session.executionStarted&&!session.contextSeeded)patchSession(session.sessionId,{contextSeed:contextSeed(history),contextLeaf:selectedParent})
    if(body.model&&body.model!==session.model)patchSession(session.sessionId,{model:body.model})
    if(session.turnRunning)throw Object.assign(Error('A turn is already running in this conversation'),{status:409})
    const human=body.turn_message_uuids?.human_message_uuid||uuid(),assistant=body.turn_message_uuids?.assistant_message_uuid||uuid(),created=iso()
    const rows=dataset.hubTranscripts[id]??=[]
    if(rows.some(row=>row.uuid===human))throw Object.assign(Error('This user message was already persisted'),{status:409})
    rows.push({uuid:human,sender:'human',index:rows.length,parent_message_uuid:selectedParent,content:[{type:'text',text:prompt}],created_at:created,updated_at:created,attachments:structuredClone(body.attachments||[]),files:structuredClone(body.files||[])})
    save('hubTranscripts',id,rows);chat.current_leaf_message_uuid=human;chat.name||=prompt.slice(0,80);chat.updated_at=created;save('chats',id,chat)
    let unsubscribe,closed=false,streamed=false,stopped=false,content=[],draftText=''
    const saveReply=(text,stopReason)=>{if(rows.some(row=>row.uuid===assistant))return;rows.push({uuid:assistant,sender:'assistant',index:rows.length,parent_message_uuid:human,content:[{type:'text',text}],stop_reason:stopReason,created_at:iso(),updated_at:iso(),attachments:[],files:[]});chat.current_leaf_message_uuid=assistant;chat.updated_at=iso();save('hubTranscripts',id,rows);save('chats',id,chat);patchSession(session.sessionId,{contextLeaf:assistant})}
    const stream=new ReadableStream({
      start(controller){
        const send=event=>{if(!closed)controller.enqueue(new TextEncoder().encode('event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n'))}
        send({type:'conversation_ready'})
        const finish=()=>{if(closed)return;closed=true;unsubscribe?.();controller.close()}
        const listener=event=>{
          if(event.sessionId!==session.sessionId)return
          const row=event.message
          if(row?.type==='stream_event'){
            let frame=row.event
            if(frame.type==='message_start'){streamed=true;frame={...frame,message:{...frame.message,uuid:assistant,parent_uuid:human}}}
            if(frame.type==='content_block_delta'&&frame.delta?.type==='text_delta')draftText+=frame.delta.text
            if(frame.type==='message_stop')stopped=true
            send(frame)
          }
          if(row?.type==='assistant')content.push(...(row.message?.content||[]))
          if(row?.type==='result'){
            const text=content.filter(row=>row.type==='text').map(row=>row.text).join('\n')||row.result||''
            if(row.is_error){send({type:'error',error:{type:'local_backend_error',message:row.errors?.join('\n')||text}});finish();return}
            if(!streamed){send({type:'message_start',message:{uuid:assistant,parent_uuid:human,id:assistant,role:'assistant',content:[],model:session.model}});send({type:'content_block_start',index:0,content_block:{type:'text',text:''}});send({type:'content_block_delta',index:0,delta:{type:'text_delta',text}});send({type:'content_block_stop',index:0});send({type:'message_delta',delta:{stop_reason:'end_turn'},usage:{}})}
            saveReply(text,'end_turn')
            if(!stopped)send({type:'message_stop'});finish()
          }
          if(event.type==='close'){if(draftText)saveReply(draftText,'user_canceled');send({type:'message_delta',delta:{stop_reason:'user_canceled'},usage:{}});if(!stopped)send({type:'message_stop'});finish()}
          if(event.type==='error'){send({type:'error',error:{type:'local_backend_error',message:event.error}});finish()}
        }
        listeners.add(listener);unsubscribe=()=>listeners.delete(listener)
        runner.send(session.sessionId,prompt,{uuid:human,content:messageContent}).catch(error=>{send({type:'error',error:{type:'local_backend_error',message:error.message}});finish()})
      },
      cancel(){if(draftText)saveReply(draftText,'user_canceled');closed=true;unsubscribe?.();runner.interrupt(session.sessionId)}
    })
    return {status:200,stream}
  }
  function refreshImported(next){
    for(const kind of ['sessions','chats','projects','channels'])if(!Array.isArray(next?.[kind]))throw Error('Source refresh omitted '+kind)
    pendingSourceUpdate=undefined
    const incoming=structuredClone(next),beforeSessions=new Map(dataset.sessions.map(row=>[row.sessionId,JSON.stringify(row)])),beforeRows=new Map(Object.entries(dataset.transcripts).map(([id,rows])=>[id,new Set(rows.map((r,i)=>r.uuid||r.event_id||JSON.stringify(r)))]))
    const independent={sessions:new Map(dataset.sessions.filter(row=>!sourceIds.sessions.has(row.sessionId)||row.executionSessionId||runner?.processes.has(row.sessionId)).map(row=>[row.sessionId,structuredClone(row)])),channels:new Map(dataset.channels.filter(row=>!sourceIds.channels.has(row.id)||row.localOverviewId).map(row=>[row.id,structuredClone(row)])),chats:new Map(dataset.chats.filter(row=>!sourceIds.chats.has(row.uuid)||row.localExecutionId).map(row=>[row.uuid,structuredClone(row)])),projects:new Map(dataset.projects.filter(row=>!sourceIds.projects.has(row.uuid)).map(row=>[row.uuid,structuredClone(row)]))}
    const currentMode=dataset.preferences.sidebarMode
    require('./sidebar-state.cjs').syncImportedSidebarRecords(state,incoming)
    if(currentMode!==undefined)state.preferences.sidebarMode=currentMode
    for(const kind of ['sessions','chats','projects','channels','remoteSessions']){
      const current=new Map(dataset[kind].map(row=>[row.sessionId||row.uuid||row.id,row])),fresh=new Map((incoming[kind]||[]).map(row=>[row.sessionId||row.uuid||row.id,row])),keep=independent[kind]||new Map(),deleted=new Set(state.deleted[kind]||[])
      for(const id of sourceIds[kind])if(!fresh.has(id)&&!keep.has(id)&&state.records[kind])delete state.records[kind][id]
      const result=[];for(const [id,base]of fresh){if(deleted.has(id))continue;const saved=state.records[kind]?.[id],originalOwn=keep.get(id),own=originalOwn&&sourceIds[kind].has(id)?kind==='channels'?{localOverviewId:originalOwn.localOverviewId,overview_session_id:originalOwn.overview_session_id}:kind==='chats'?{localExecutionId:originalOwn.localExecutionId,current_leaf_message_uuid:originalOwn.current_leaf_message_uuid}:originalOwn:originalOwn,row={...base,...saved,...own};if(originalOwn&&sourceIds[kind].has(id)&&kind==='sessions'){for(const key of ['title','createdAt','lastActivityAt','lastFocusedAt','isArchived','isStarred','color','folderExists','forkedFromSessionId','forkedAtMessageUuid','lineageDetached']){if(Object.hasOwn(base,key))row[key]=base[key];else delete row[key]}if(!originalOwn.isRunning&&!originalOwn.turnRunning&&!runner?.processes.get(id)?.active)for(const key of ['cwd','originCwd']){if(Object.hasOwn(base,key))row[key]=base[key];else delete row[key]}}const existing=current.get(id);if(existing){for(const key of Object.keys(existing))if(!(key in row))delete existing[key];Object.assign(existing,row);result.push(existing)}else result.push(row)}
      for(const [id,row]of current)if(!fresh.has(id)&&!sourceIds[kind].has(id)&&!deleted.has(id))result.push(row)
      for(const [id,row]of keep)if(!fresh.has(id)&&sourceIds[kind].has(id)&&!deleted.has(id)){const existing=current.get(id)||row;Object.assign(existing,row,{referenceSourceMissing:true});result.push(existing)}
      dataset[kind].splice(0,dataset[kind].length,...result);sourceIds[kind]=new Set(fresh.keys())
    }
    const mergeRows=(source,local)=>{const map=new Map(source.map((row,i)=>[row.uuid||row.event_id||JSON.stringify(row),row]));for(const row of local)map.set(row.uuid||row.event_id||JSON.stringify(row),row);return [...map.values()]}
    for(const kind of ['transcripts','hubTranscripts','remoteTranscripts']){const fresh=incoming[kind]||{},current=dataset[kind];for(const id of sourceTranscriptIds[kind])if(!(id in fresh)&&!independent.sessions.has(id)&&!independent.chats.has(id))delete current[id];for(const [id,rows]of Object.entries(fresh)){const own=kind==='transcripts'?independent.sessions.has(id):kind==='hubTranscripts'?independent.chats.has(id):false;current[id]=own?mergeRows(rows,current[id]||[]):rows}sourceTranscriptIds[kind]=new Set(Object.keys(fresh))}
    const protectedKeys=new Set(['sessions','chats','projects','channels','remoteSessions','transcripts','hubTranscripts','remoteTranscripts','preferences'])
    for(const [key,value]of Object.entries(incoming))if(!protectedKeys.has(key))dataset[key]=value
    Object.assign(dataset.preferences,incoming.preferences||{},state.preferences)
    state.sourceGeneration=Math.max((state.sourceGeneration||1)+1,Date.now());projects?.seedImported();cowork?.refreshImported?.();persist()
    for(const [id]of beforeSessions)if(!dataset.sessions.some(row=>row.sessionId===id))event({type:'deleted',sessionId:id})
    for(const row of dataset.sessions){if(!beforeSessions.has(row.sessionId))event({type:'start',sessionId:row.sessionId,session:row});else if(beforeSessions.get(row.sessionId)!==JSON.stringify(row))announce(row);if(!independent.sessions.has(row.sessionId)){const known=beforeRows.get(row.sessionId)||new Set();for(const message of dataset.transcripts[row.sessionId]||[])if(!known.has(message.uuid||message.event_id||JSON.stringify(message)))event({type:'message',sessionId:row.sessionId,message:{...message,isReplay:true}})}}
    emit({suffix:'AppPreferences_$_preferencesChanged',args:[structuredClone(dataset.preferences)]})
    const update={sidebarImport:dataset.sidebarImport,revision:dataset.sourceRevision||dataset.sidebarImport?.revision||dataset.importedAt,at:new Date().toISOString()},busy=dataset.sessions.some(row=>row.isRunning||row.turnRunning);pendingSourceUpdate=busy?update:undefined;emit({suffix:'Reference_$_sourceUpdated',args:[{...update,busy}]});return {revision:update.revision,busy,sessions:dataset.sessions.length}
  }
  const workspace={adapter:()=>createAdapter({root:referenceRoot,dataset,buildProps,localBackend:backend==='claude-code'}),dataset,state,persist,save,remove,refreshImported,subscribe:listener=>{listeners.add(listener);return ()=>listeners.delete(listener)},ipc,api,local,patchSession,addSession,append,event,dispose:()=>{routines?.dispose();sideChats?.dispose();projects?.dispose();cowork?.dispose?.();integrations?.dispose?.();workspace.secondary?.dispose();runner?.dispose();terminals?.dispose()}}
  if(backend==='claude-code'){for(const session of dataset.sessions)if(session.executionSessionId&&(session.isRunning||session.turnRunning)){patchSession(session.sessionId,{isRunning:false,turnRunning:false,pendingToolPermissions:[],interruptedQueue:session.queuedMessages||[],queuedMessages:[],error:'The local execution host restarted during this turn. Review the transcript before resuming.',errorCategory:'interrupted'})}const {ClaudeRunner}=require('./runner.cjs');runner=new ClaudeRunner({workspace,folder,...runnerOptions});const {Terminals}=require('./terminal.cjs');terminals=new Terminals({dataset,emit});const {SideChats}=require('./sidechat.cjs');sideChats=new SideChats({workspace,runner})}
  const {createIntegrations}=require('./integrations.cjs');integrations=createIntegrations({folder:folder||process.cwd(),state,persist,local,dataset,emit})
  const {createSecondary}=require('./secondary.cjs');const previewRoots=[folder||process.cwd()];const secondary=createSecondary({emit,roots:previewRoots});workspace.secondary=secondary;workspace.integrations=integrations;workspace.runner=runner
  if(backend==='claude-code'){const {Projects}=require('./projects.cjs');projects=new Projects({workspace,state,persist,folder,runner});workspace.projects=projects;const {createCowork}=require('./cowork.cjs');cowork=createCowork({workspace,runner,root:path.join(folder,'cowork'),emit,open:intent=>{for(const selected of [...cowork?.state.folders||[],...(cowork?.state.spaces||[]).flatMap(space=>space.folders.map(item=>item.path))])if(!previewRoots.includes(selected))previewRoots.push(selected);for(const session of dataset.sessions.filter(row=>row.sessionType==='cowork'))for(const selected of [session.cwd,...session.userSelectedFolders||[]])if(!previewRoots.includes(selected))previewRoots.push(selected);return secondary.open(intent)}});workspace.cowork=cowork}
  const {createServices}=require('./services.cjs');services=createServices({workspace,state,persist,backend});const {Routines}=require('./routines.cjs');routines=new Routines({workspace,state,persist,runner,folder:folder||process.cwd(),emit});workspace.routines=routines
  return workspace
}
module.exports={createWorkspace}
