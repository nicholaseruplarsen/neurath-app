const { spawn } = require('node:child_process')
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto')
class ClaudeRunner {
  constructor({workspace,folder,command,spawnProcess=spawn}) {this.workspace=workspace;this.folder=folder;this.command=command||process.env.REFERENCE_CLAUDE_BIN||[path.join(os.homedir(),'.local/bin/claude'),'/opt/homebrew/bin/claude','/usr/local/bin/claude'].find(file=>fs.existsSync(file))||'claude';this.spawnProcess=spawnProcess;this.processes=new Map();this.permissions=new Map();this.controls=new Map()}
  async start(options={}) {
    const cwd=path.resolve(options.cwd||this.folder)
    if(!fs.statSync(cwd).isDirectory())throw Error('The session folder is not a directory')
    const id='local_'+crypto.randomUUID(),now=Date.now()
    const session={sessionId:id,cwd,originCwd:cwd,title:options.title||String(options.message||'New conversation').slice(0,80),createdAt:now,lastActivityAt:now,isRunning:false,turnRunning:false,model:options.model||'sonnet',effortLevel:options.effortLevel||options.effort||'high',permissionMode:options.permissionMode||'default',...typeof options.fastMode==='boolean'&&{fastMode:options.fastMode},...options.maxThinkingTokens!==undefined&&{maxThinkingTokens:options.maxThinkingTokens},useWorktree:options.useWorktree===true,...options.tools&&{tools:options.tools},...options.additionalDirectories&&{additionalDirectories:options.additionalDirectories},...options.systemPromptAddendum&&{systemPromptAddendum:options.systemPromptAddendum},...options.mcpConfig&&{mcpConfig:options.mcpConfig}}
    this.workspace.addSession(session)
    if(options.message)await this.send(id,options.message)
    return id
  }
  signature(session){return JSON.stringify([session.model,session.effortLevel||session.effort,session.permissionMode,session.allowedTools,session.tools,session.systemPromptAddendum,session.mcpConfig,session.additionalDirectories,session.strictMcpConfig,session.disallowedTools,session.fastMode,session.maxThinkingTokens])}
  boot(session) {
    let record=this.processes.get(session.sessionId)
    if(record){if(record.active||record.signature===this.signature(session))return record;this.processes.delete(session.sessionId);record.stopped=true;record.child.kill('SIGTERM')}
    const args=['-p','--input-format','stream-json','--output-format','stream-json','--verbose','--include-partial-messages','--permission-prompt-tool=stdio','--permission-mode',session.permissionMode||'default']
    if(session.allowedTools?.length)args.push('--allowedTools',session.allowedTools.join(','))
    if(session.tools)args.push('--tools',session.tools.join(','))
    if(session.mcpConfig)args.push('--mcp-config',typeof session.mcpConfig==='string'?session.mcpConfig:JSON.stringify(session.mcpConfig))
    if(typeof session.fastMode==='boolean')args.push('--settings',JSON.stringify({fastMode:session.fastMode}))
    if(session.strictMcpConfig)args.push('--strict-mcp-config')
    if(session.disallowedTools?.length)args.push('--disallowedTools',session.disallowedTools.join(','))
    for(const directory of session.additionalDirectories||[])args.push('--add-dir',directory)
    if(session.systemPromptAddendum)args.push('--append-system-prompt',session.systemPromptAddendum)
    if(session.model)args.push('--model',session.model)
    if(session.effortLevel||session.effort)args.push('--effort',session.effortLevel||session.effort)
    if(session.executionSessionId&&session.executionStarted)args.push('--resume',session.executionSessionId)
    else {
      const executionId=crypto.randomUUID()
      const parent=session.forkSourceCliSessionId||session.cliSessionId
      if(parent){args.push('--resume',parent,'--fork-session');if(session.forkedAtMessageUuid)args.push('--resume-session-at',session.forkedAtMessageUuid)}
      args.push('--session-id',executionId)
      this.workspace.patchSession(session.sessionId,{executionSessionId:executionId})
    }
    if(session.useWorktree&&!session.executionStarted)args.push('--worktree','replica-'+session.sessionId.slice(-8))
    const env={...process.env};delete env.CLAUDECODE;delete env.ELECTRON_RUN_AS_NODE;if(session.maxThinkingTokens!==undefined)env.MAX_THINKING_TOKENS=String(session.maxThinkingTokens)
    const child=this.spawnProcess(this.command,args,{cwd:session.cwd,env,stdio:['pipe','pipe','pipe']})
    record={child,buffer:'',stderr:'',settled:false,queue:[],active:null,signature:this.signature(session)};this.processes.set(session.sessionId,record)
    child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8')
    child.stdout.on('data',text=>{
      record.buffer+=text
      if(record.buffer.length>32*1024*1024){this.fail(session.sessionId,record,'Claude Code emitted an oversized protocol record');child.kill('SIGTERM');return}
      for(;;){const end=record.buffer.indexOf('\n');if(end<0)break;const line=record.buffer.slice(0,end);record.buffer=record.buffer.slice(end+1);if(!line.trim())continue
        let row;try{row=JSON.parse(line)}catch{this.fail(session.sessionId,record,'Claude Code emitted invalid stream JSON');child.kill('SIGTERM');return}
        this.frame(session,record,row)
      }
    })
    child.stdin.on('error',error=>this.fail(session.sessionId,record,error.message))
    child.stderr.on('data',text=>{record.stderr=(record.stderr+text).slice(-8192)})
    child.on('error',error=>{this.fail(session.sessionId,record,error.message);if(this.processes.get(session.sessionId)===record)this.processes.delete(session.sessionId)})
    child.on('exit',(code,signal)=>{
      if(this.processes.get(session.sessionId)!==record)return
      if(record.active&&code!==0&&!record.stopped)this.fail(session.sessionId,record,record.stderr.trim()||`Claude Code exited (${signal||code})`)
      if(this.processes.get(session.sessionId)===record)this.processes.delete(session.sessionId)
      this.clearPermissions(session.sessionId)
      this.workspace.patchSession(session.sessionId,{isRunning:false,turnRunning:false,pendingToolPermissions:[]})
      this.workspace.event({type:'close',sessionId:session.sessionId})
    })
    return record
  }
  async send(id,text,options={}) {
    if(typeof text!=='string'||!text.trim())throw Error('Message must contain text')
    const session=this.workspace.local(id)
    if(session.isArchived)throw Error('Unarchive this session before sending a message')
    if(this.workspace.integrations?.prepare){if(Object.keys(this.workspace.integrations.store.mcpServers||{}).length)await this.workspace.integrations.prepare();if(!session.strictMcpConfig)this.workspace.patchSession(id,{mcpConfig:undefined,disallowedTools:undefined,...this.workspace.integrations.cliOptions(id)})}
    const record=this.boot(session),message={type:'user',uuid:options.uuid||crypto.randomUUID(),session_id:session.executionSessionId,parent_tool_use_id:null,message:{role:'user',content:options.content||text},timestamp:new Date().toISOString()}
    if(record.active){record.queue.push(message);this.workspace.patchSession(id,{queuedMessages:record.queue.map(row=>({uuid:row.uuid,text:row.message.content}))});return {queued:true,uuid:message.uuid}}
    this.dispatch(session,record,message)
    return {queued:false,uuid:message.uuid}
  }
  dispatch(session,record,message) {
    record.active=message;record.settled=false
    this.workspace.patchSession(session.sessionId,{isRunning:true,turnRunning:true,error:undefined,pendingToolPermissions:[],lastActivityAt:Date.now(),queuedMessages:record.queue.map(row=>({uuid:row.uuid,text:row.message.content}))})
    this.workspace.append(session.sessionId,message)
    this.workspace.event({type:'start',sessionId:session.sessionId,session})
    const wire={...message,message:{...message.message}}
    if(!session.contextSeeded&&session.contextSeed){wire.message.content=typeof message.message.content==='string'?session.contextSeed+message.message.content:[{type:'text',text:session.contextSeed},...message.message.content];this.workspace.patchSession(session.sessionId,{contextSeeded:true})}
    record.child.stdin.write(JSON.stringify(wire)+'\n')
  }
  frame(session,record,row) {
    const id=session.sessionId
    if(row.type==='control_request'&&row.request?.subtype==='can_use_tool') {
      const requestId=row.request_id,request={sessionId:id,requestId,toolUseId:row.request.tool_use_id||requestId,toolName:row.request.tool_name,input:row.request.input||{},description:row.request.decision_reason,requestedAt:Date.now(),suggestions:row.request.permission_suggestions||[]}
      this.permissions.set(requestId,{record,session,request,wire:row.request})
      this.workspace.patchSession(id,{pendingToolPermissions:[...(session.pendingToolPermissions||[]),request]})
      this.workspace.event({type:'tool_permission_request',sessionId:id,request});return
    }
    if(row.type==='control_response'){const response=row.response,pending=this.controls.get(response?.request_id);if(pending){clearTimeout(pending.timer);this.controls.delete(response.request_id);if(response.subtype==='error')pending.reject(Error(response.error||'Claude Code control request failed'));else pending.resolve(response.response)}return}
    if(row.type==='system'&&row.subtype==='init') {
      const unchanged=record.signature===this.signature(session);this.workspace.patchSession(id,{executionStarted:true,executionSessionId:row.session_id||session.executionSessionId,...Array.isArray(row.mcp_servers)&&{sdkMcpServers:row.mcp_servers.map(server=>({...Object.fromEntries(['name','status','scope','transport','toolCount','origin','error'].filter(key=>server[key]!==undefined).map(key=>[key,server[key]])),scope:server.scope||'local'}))},...row.cwd&&{cwd:row.cwd},actualModel:row.model,...unchanged&&row.model&&{model:row.model}});if(unchanged)record.signature=this.signature(session);return
    }
    if(row.type==='assistant'||row.type==='user'||row.type==='result'||row.type==='system')this.workspace.append(id,{...row,timestamp:row.timestamp||new Date().toISOString()})
    else this.workspace.event({type:'message',sessionId:id,message:row,userMessageUuid:record.active?.uuid})
    if(row.type==='result') {
      if(row.is_error){this.fail(id,record,row.errors?.join('\n')||row.result||'Claude Code reported a failed turn');record.child.kill('SIGTERM');return}
      record.active=null;record.settled=true
      this.workspace.patchSession(id,{isRunning:false,turnRunning:false,lastActivityAt:Date.now()})
      this.workspace.event({type:'session_updated',sessionId:id,session})
      const next=record.queue.shift();if(next){const nextRecord=this.boot(session);if(nextRecord!==record)nextRecord.queue.push(...record.queue.splice(0));this.dispatch(session,nextRecord,next)}
    }
  }
  respond(requestId,decision,input) {
    const pending=this.permissions.get(requestId);if(!pending)throw Error('This permission request is no longer pending')
    if(!['allow','always','deny'].includes(decision))throw Error('Unsupported permission decision')
    const response=decision==='deny'?{behavior:'deny',message:'The user denied this tool request'}:{behavior:'allow',updatedInput:input||pending.wire.input}
    if(decision==='always'){
      const suggestions=pending.wire.permission_suggestions||[]
      if(!suggestions.length)throw Error('No persistent permission rule was offered for this request')
      response.updatedPermissions=suggestions.map(rule=>({...rule,destination:'session'}))
      const allowed=new Set(pending.session.allowedTools||[])
      for(const suggestion of suggestions)for(const rule of suggestion.rules||[])if(rule.toolName)allowed.add(rule.ruleContent?`${rule.toolName}(${rule.ruleContent})`:rule.toolName)
      this.workspace.patchSession(pending.session.sessionId,{allowedTools:[...allowed]})
    }
    pending.record.child.stdin.write(JSON.stringify({type:'control_response',response:{subtype:'success',request_id:requestId,response}})+'\n')
    this.permissions.delete(requestId)
    this.workspace.patchSession(pending.session.sessionId,{pendingToolPermissions:(pending.session.pendingToolPermissions||[]).filter(row=>row.requestId!==requestId)})
    this.workspace.event({type:'tool_permission_resolved',sessionId:pending.session.sessionId,request:pending.request})
    return true
  }
  control(id,request){
    const record=this.processes.get(id);if(!record)throw Error('This session has no running Claude Code process')
    const request_id=crypto.randomUUID();return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.controls.delete(request_id);reject(Error('Claude Code did not answer the control request'))},10000);timer.unref();this.controls.set(request_id,{id,resolve,reject,timer});record.child.stdin.write(JSON.stringify({type:'control_request',request_id,request})+'\n')})
  }
  clearPermissions(id){for(const [key,value] of this.controls)if(value.id===id){clearTimeout(value.timer);value.reject(Error('Claude Code process stopped'));this.controls.delete(key)}for(const [key,value] of this.permissions)if(value.session.sessionId===id){this.permissions.delete(key);this.workspace.event({type:'tool_permission_resolved',sessionId:id,request:value.request})}}
  fail(id,record,message) {
    if(record.failed)return
    record.failed=true;record.active=null;record.queue=[];this.clearPermissions(id)
    this.workspace.patchSession(id,{isRunning:false,turnRunning:false,error:message,errorCategory:'cli_error',pendingToolPermissions:[]})
    this.workspace.event({type:'error',sessionId:id,error:message})
  }
  interrupt(id) {
    const record=this.processes.get(id);if(!record)return false
    record.child.stdin.write(JSON.stringify({type:'control_request',request_id:crypto.randomUUID(),request:{subtype:'interrupt'}})+'\n')
    return true
  }
  stop(id) {const record=this.processes.get(id);if(!record)return false;record.stopped=true;record.queue=[];this.clearPermissions(id);this.workspace.patchSession(id,{isRunning:false,turnRunning:false,queuedMessages:[],pendingToolPermissions:[]});record.child.kill('SIGTERM');return true}
  dispose(){for(const id of this.processes.keys())this.stop(id)}
}
module.exports={ClaudeRunner}
