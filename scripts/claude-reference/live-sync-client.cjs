const {applySidebarImport,SIDEBAR_FIELDS}=require('./sidebar-state.cjs')
const LIVE_SIDEBAR_FIELDS=SIDEBAR_FIELDS.filter(key=>!['lastKnownMode','coworkOnly'].includes(key))
const QUERY_ROOTS=['chat_conversation_list','chat_conversation_tree','conversation_search_v2','project_list','project_list_v2','project_list_conversations','cc-project-groupings','cc-project-channels','channel_timeline','cc-channel-thread','cc-channel-bound-sessions','cc-channel-project-config','project-thread-roots','palette_project_threads','channel-bound-thread-roots','cc-channel-declared-artifacts','channel-soft-nebula','cowork-remote-sessions','cowork-local-sessions','cowork-served-sidebar','served-recents-search']
// Data synchronization updates the mounted stores. Frontend code is adopted on
// the next normal launch, never through an automatic navigation or reload.
function installLiveSync({window,apply,fields,queryRoots,canReadTranscripts=async()=>true}){
 let disposed=false,chain=Promise.resolve(),lastRevision,pendingTranscript=false,busy=false
 function hasDraft(){return [...window.document.querySelectorAll('textarea,[contenteditable=true],[role=textbox]')].some(el=>!el.disabled&&(('value' in el?el.value:el.textContent)||'').trim())}
 async function checkTranscripts(){const client=window.__CLAUDE_REFERENCE_QUERY_CLIENT__;if(disposed||!pendingTranscript||busy||hasDraft()||!client||!await canReadTranscripts())return false;await client.invalidateQueries({predicate:q=>q.queryKey?.[0]==='chat_conversation_tree',refetchType:'active'});pendingTranscript=false;return true}
 async function update(detail){
  if(disposed||!detail)return false
  if(detail.kind==='frontend-update'){window.claudeReferenceUpdateAvailable=detail;window.dispatchEvent(new window.CustomEvent('reference-frontend-update-available',{detail}));return false}
  const signature=detail.revision&&detail.revision+':'+!!detail.busy
  if(signature&&signature===lastRevision)return false
  if(detail.sidebarImport){
   apply(window.localStorage,detail.sidebarImport)
   const store=window.__CLAUDE_REFERENCE_DFRAME_STORE__
   if(store?.setState){const initial=store.getInitialState?.()||{},incoming=detail.sidebarImport.fields||{},patch={};for(const key of fields){if(Object.hasOwn(incoming,key))patch[key]=incoming[key];else if(Object.hasOwn(initial,key))patch[key]=initial[key]}store.setState(patch)}
  }
  busy=!!detail.busy
  const deferTranscript=busy||hasDraft()||!await canReadTranscripts();if(deferTranscript)pendingTranscript=true
  const client=window.__CLAUDE_REFERENCE_QUERY_CLIENT__
  if(client)await client.invalidateQueries({predicate:query=>queryRoots.includes(query.queryKey?.[0])&&!(deferTranscript&&query.queryKey?.[0]==='chat_conversation_tree'),refetchType:'active'})
  if(!deferTranscript)pendingTranscript=false
  lastRevision=signature
  return true
 }
 function receive(detail){chain=chain.catch(()=>{}).then(()=>update(detail));return chain}
 const listener=event=>{receive(event.detail).catch(error=>console.error('Replica live state update:',error))}
 window.addEventListener('reference-source-updated',listener)
 const unsubscribe=window.claudeReference?.onSourceUpdate?.(detail=>{receive(detail).catch(error=>console.error('Replica live state update:',error))})
 const timer=window.setInterval(()=>checkTranscripts().catch(error=>console.error('Replica transcript update:',error)),2000)
 return {receive,checkTranscripts,dispose(){disposed=true;window.clearInterval(timer);window.removeEventListener('reference-source-updated',listener);unsubscribe?.()}}
}
function liveSyncClientSource(){return `globalThis.__claudeReferenceLiveSync?.dispose();globalThis.__claudeReferenceLiveSync=(${installLiveSync.toString()})({window,canReadTranscripts:async()=>{try{const status=window.claudeReference?.refreshState?await window.claudeReference.refreshState():await fetch('/__reference/refresh-state').then(r=>r.json());return !status.busy}catch{return false}},fields:${JSON.stringify(LIVE_SIDEBAR_FIELDS)},queryRoots:${JSON.stringify(QUERY_ROOTS)},apply:(storage,value)=>(${applySidebarImport.toString()})(storage,value,${JSON.stringify(SIDEBAR_FIELDS)})});`}
module.exports={installLiveSync,liveSyncClientSource,QUERY_ROOTS,LIVE_SIDEBAR_FIELDS}
