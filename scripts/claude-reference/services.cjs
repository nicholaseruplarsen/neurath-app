// Account-facing settings belong to this independent workspace. No Anthropic
// account writes, subscription changes, or synthetic quota resets are performed.
function createServices({workspace,state,persist,backend}){
 state.services??={settings:{},privacy:[],notifications:{},codeSettings:{enabled:true,has_completed_onboarding:true},profile:{}}
 const own=state.services,ok=body=>({status:200,body})
 own.notifications??={}
 own.notifications.preferences??={feature_preference:{}}
 own.notifications.effective_preferences??={}
 function api(path,method,body){
  if(path==='/v1/privacy-consents'){
   if(method==='GET')return ok({consents:own.privacy})
   if(method==='PUT'){if(typeof body.consent_type!=='string'||!['CONSENT_DECISION_OPT_IN','CONSENT_DECISION_OPT_OUT'].includes(body.consent_decision))throw Error('Invalid consent');own.privacy=own.privacy.filter(row=>row.consent_type!==body.consent_type);own.privacy.push({...body,updated_at:new Date().toISOString()});persist();return ok({})}
  }
  if(/\/claude_code\/organizations\/[^/]+\/user_settings$/.test(path)){
   if(method==='GET')return ok(own.codeSettings)
   if(['PUT','PATCH'].includes(method)){Object.assign(own.codeSettings,body);persist();return ok(own.codeSettings)}
  }
  if(/\/claude_code\/organizations\/[^/]+\/permission_mode_policy$/.test(path))return ok({auto_permissions:{allowed:true,managed:false},bypass_permissions:{allowed:false,managed:true}})
  if(/\/bootstrap\/[^/]+\/(system_prompts|cowork_sysprompt_map)$/.test(path))return ok({})
  if(/\/organizations\/[^/]+\/notification\/preferences$/.test(path)){
   if(method==='GET')return ok(own.notifications)
   if(['PUT','PATCH'].includes(method)){Object.assign(own.notifications,body);persist();return ok(own.notifications)}
  }
  if(/\/organizations\/[^/]+\/members\/display_info$/.test(path))return ok([{account_uuid:workspace.dataset.accountUuid,full_name:workspace.dataset.accountName||'Local user'}])
  if(/\/organizations\/[^/]+$/.test(path)&&method==='GET'){const boot=workspace.adapter().api('/api/bootstrap').body;return ok(boot.account.memberships[0].organization)}
  if(/\/organizations\/[^/]+\/usage$/.test(path)&&method==='GET'){const empty={five_hour:null,seven_day:null,seven_day_opus:null,seven_day_sonnet:null,extra_usage:null},id=workspace.runner?.processes.keys().next().value;if(!id)return ok(empty);return workspace.runner.control(id,{subtype:'get_usage',skip_behaviors:true}).then(result=>{const value=result?.usage||result||{};return ok(Object.fromEntries(Object.entries(empty).map(([key,fallback])=>[key,value[key]??fallback])))}).catch(()=>ok(empty))}
  if(path==='/api/account/raven_eligible'&&method==='GET')return ok({eligible:backend==='claude-code',can_start:backend==='claude-code'})
  if(path==='/api/account_profile'&&['PUT','PATCH'].includes(method)){for(const key of ['full_name','display_name','conversation_preferences'])if(key in body)own.profile[key]=body[key];if(body.full_name||body.display_name)workspace.dataset.accountName=body.full_name||body.display_name;persist();return ok({...workspace.adapter().api(path).body,...own.profile})}
  if(path==='/api/account_profile'&&method==='GET')return ok({...workspace.adapter().api(path).body,...own.profile})
  if(path.endsWith('/kyc_status')&&method==='GET')return ok({status:'not_required'})
  if(path.endsWith('/library/discover/home')&&method==='GET')return ok({blocks:[]})
  // The current library client flattens `page.items`; the old `data`
  // envelope inserts undefined into its skill inventory and crashes settings.
  if((path.endsWith('/library/mine')||path.endsWith('/library/discover/browse'))&&method==='GET')return ok({items:[],has_more:false,next_cursor:null,total_count:0,facets:{categories:[],sources:[]}})
  if(path.endsWith('/marketplaces/list-default-marketplaces')&&method==='GET')return ok({marketplaces:[]})
 }
 function ipc(service,method){
  // Native HistoryImport concerns a separately configured third-party profile,
  // not this workspace's CLAUDE.md or Cowork memory. None is configured here.
  if(service==='HistoryImport'){
   if(method==='listInstructionTexts')return {handled:true,value:[]}
   if(method==='instructionTextAdded')return {handled:true,value:null}
  }
  return {handled:false}
 }
 return {api,ipc}
}
module.exports={createServices}
