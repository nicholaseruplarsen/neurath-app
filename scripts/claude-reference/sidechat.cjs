const crypto=require('node:crypto')
class SideChats {
 constructor({workspace,runner}){this.workspace=workspace;this.runner=runner;this.active=new Map();this.unsubscribe=workspace.subscribe(event=>this.onEvent(event))}
 start(parentId){this.stop(parentId);const parent=this.workspace.local(parentId),source=parent.executionSessionId||parent.cliSessionId;if(!source)throw Error('Send a message in the main conversation before opening a side chat')
  const id='local_'+crypto.randomUUID(),session={...parent,sessionId:id,title:parent.title+' · Side chat',referenceHidden:true,executionSessionId:undefined,executionStarted:false,forkSourceCliSessionId:source,isRunning:false,turnRunning:false,isArchived:false,pendingToolPermissions:[],queuedMessages:[],tools:['Read','Grep','Glob'],allowedTools:['Read','Grep','Glob'],mcpConfig:undefined,systemPromptAddendum:'This is a read-only side question about the parent conversation. Answer without changing files or running commands.',createdAt:Date.now(),lastActivityAt:Date.now()}
  this.workspace.addSession(session);this.active.set(parentId,id);this.workspace.event({type:'side_chat_ready',sessionId:parentId});return null
 }
 send(parent,text){const id=this.active.get(parent);if(!id)throw Error('Open the side chat before sending a message');return this.runner.send(id,text)}
 stop(parent){const id=this.active.get(parent);if(!id)return false;this.active.delete(parent);this.runner.stop(id);this.workspace.event({type:'side_chat_closed',sessionId:parent});return true}
 interrupt(parent){const id=this.active.get(parent);return id?this.runner.interrupt(id):false}
 onEvent(event){const entry=[...this.active].find(([,id])=>id===event.sessionId);if(!entry)return;const parent=entry[0],row=event.message,emit=payload=>this.workspace.event({sessionId:parent,...payload})
  if(row?.type==='stream_event'&&row.event?.delta?.type==='text_delta')emit({type:'side_chat_assistant_delta',data:row.event.delta.text})
  if(row?.type==='assistant'){const text=(row.message?.content||[]).filter(c=>c.type==='text').map(c=>c.text).join('\n');if(text)emit({type:'side_chat_assistant',data:text});for(const block of row.message?.content||[])if(block.type==='tool_use')emit({type:'side_chat_tool_use',data:JSON.stringify({name:block.name,input:block.input})})}
  if(row?.type==='result')emit({type:'side_chat_turn_end',...row.is_error&&{error:row.result}})
  if(event.type==='error')emit({type:'side_chat_error',error:event.error})
  if(event.type==='close'){this.active.delete(parent);emit({type:'side_chat_closed'})}
 }
 dispose(){for(const parent of this.active.keys())this.stop(parent);this.unsubscribe()}
}
module.exports={SideChats}
