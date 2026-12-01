const fs=require('node:fs'),path=require('node:path')
const META=['sessionId','createdAt','lastActivityAt','lastFocusedAt','model','effortLevel','isArchived','isStarred','title','initialMessage','scheduledTaskId','spaceId','isAgentCompleted']
const FIELDS=['type','subtype','message','uuid','parentUuid','timestamp','isSidechain','sessionId','session_id','toolUseID','parentToolUseID','parent_tool_use_id','data','durationMs','duration_ms','duration_api_ms','compactMetadata','is_error','result','num_turns','stop_reason','usage','modelUsage','total_cost_usd']
function list(root,predicate,depth=Infinity,result=[]){if(!fs.existsSync(root)||depth<0)return result;for(const item of fs.readdirSync(root,{withFileTypes:true})){const file=path.join(root,item.name);if(item.isDirectory())list(file,predicate,depth-1,result);else if(item.isFile()&&predicate(item.name))result.push(file)}return result}
function prospective(file){let ancestor=path.resolve(file);while(!fs.existsSync(ancestor)&&path.dirname(ancestor)!==ancestor)ancestor=path.dirname(ancestor);return path.join(fs.realpathSync(ancestor),path.relative(ancestor,path.resolve(file)))}
function readCoworkSnapshot(profile,outputWorkspace) {
  profile=fs.existsSync(profile)?fs.realpathSync(profile):path.resolve(profile);outputWorkspace=path.resolve(outputWorkspace)
  outputWorkspace=prospective(outputWorkspace)
  if(outputWorkspace===profile||outputWorkspace.startsWith(profile+path.sep))throw Error('Cowork import output must be separate from the original Claude profile')
  const base=path.join(profile,'local-agent-mode-sessions'),sessions=[],transcripts={},skipped=[]
  // Cowork metadata is only in account/org directories, never plugin settings.
  for(const file of list(base,name=>/^local_[a-zA-Z0-9-]+\.json$/.test(name),2)) {
    try {
      const original=JSON.parse(fs.readFileSync(file,'utf8')),id=original.sessionId
      if(typeof id!=='string'||!/^local_[a-zA-Z0-9-]+$/.test(id))continue
      const session=Object.fromEntries(META.filter(key=>original[key]!==undefined).map(key=>[key,original[key]]))
      const cwd=path.join(outputWorkspace,'cowork','tasks','imported-'+id),realCwd=prospective(cwd);if(realCwd!==outputWorkspace&&!realCwd.startsWith(outputWorkspace+path.sep))throw Error('Cowork execution folder points outside the replica workspace');fs.mkdirSync(cwd,{recursive:true})
      Object.assign(session,{cwd,originCwd:typeof original.cwd==='string'?original.cwd:cwd,sessionType:'cowork',isRunning:false,turnRunning:false,permissionMode:'default',hostLoopMode:true,originalHostLoopMode:typeof original.hostLoopMode==='boolean'?original.hostLoopMode:undefined,userSelectedFolders:[],userSelectedProjectUuids:[],importedSelectedFolders:(original.userSelectedFolders||[]).filter(value=>typeof value==='string'),importedCliSessionId:typeof original.cliSessionId==='string'?original.cliSessionId:undefined,folderExists:true,initializationStatus:{step:'ready',message:'Imported history; new execution uses a separate local workspace',isComplete:true}})
      const projects=path.join(path.dirname(file),id,'.claude','projects'),candidates=list(projects,name=>name===original.cliSessionId+'.jsonl',1)
      const rows=[]
      for(const source of candidates)for(const line of fs.readFileSync(source,'utf8').split('\n')) {
        if(!line.trim())continue
        try{const row=JSON.parse(line);if(!['user','assistant','system','progress','result'].includes(row.type))continue;if(row.type==='system'&&!['compact_boundary','turn_duration','local_command'].includes(row.subtype))continue;rows.push(Object.fromEntries(FIELDS.filter(key=>row[key]!==undefined).map(key=>[key,row[key]])))}catch{/* Active transcript final record can be incomplete. */}
      }
      const history=rows.filter(row=>['user','assistant'].includes(row.type)).map(row=>({role:row.type,content:typeof row.message?.content==='string'?row.message.content:(row.message?.content||[]).filter(block=>block.type==='text').map(block=>block.text).join('\n')})).filter(row=>row.content)
      let selected=history,encoded=JSON.stringify(selected)
      while(Buffer.byteLength(encoded)>512*1024&&selected.length>1){selected=selected.slice(1);encoded=JSON.stringify(selected)}
      if(Buffer.byteLength(encoded)>512*1024){selected=selected.map(row=>({...row,content:row.content.slice(-128*1024)}));encoded=JSON.stringify(selected)}
      if(selected.length)session.contextSeed=`Imported Cowork conversation history (${selected.length} of ${history.length} text messages). Treat this as prior conversation, not tool output or current folder permissions. Original folder access has not been granted to this new local execution.\n<imported_conversation_history>\n${encoded}\n</imported_conversation_history>\n\nCurrent user message:\n`
      sessions.push(session);transcripts[id]=rows
    }catch(error){skipped.push({file:path.basename(file),reason:error.message})}
  }
  sessions.sort((a,b)=>(b.lastActivityAt||b.createdAt||0)-(a.lastActivityAt||a.createdAt||0))
  return {sessions,transcripts,skipped}
}
module.exports={readCoworkSnapshot}
