const fs=require('node:fs'),path=require('node:path')
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)
// Keep the native JSON value as written. Some app versions serialize a bucket;
// others persist its arrays and objects directly.
function scopedValue(raw,accountUuid,organizationUuid){let value=raw;try{if(typeof raw==='string')value=JSON.parse(raw)}catch{return undefined}if(!object(value))return undefined;const selected={};for(const [key,row]of Object.entries(value)){const parts=key.split('/');if(parts[0]!==accountUuid||parts.length!==2||!UUID.test(parts[1])||organizationUuid&&parts[1]!==organizationUuid)continue;selected[key]=structuredClone(row)}return typeof raw==='string'?JSON.stringify(selected):selected}
function selectUiPreferences(config,{accountUuid,organizationUuid}={}){
 const result={epitaxyPrefs:{}};if(!UUID.test(accountUuid||'')||organizationUuid&&!UUID.test(organizationUuid))return result
 const bucket=config?.preferences?.epitaxyPrefs;if(!object(bucket))return result
 const orderKey='code-projects-order.'+accountUuid
 if(Object.hasOwn(bucket,orderKey)){const raw=bucket[orderKey];let value=raw;try{if(typeof raw==='string')value=JSON.parse(raw)}catch{}if(Array.isArray(value)&&value.every(item=>typeof item==='string'))result.epitaxyPrefs[orderKey]=structuredClone(raw)}
 for(const key of ['dframe-code-sections','dframe-group-scopes'])if(Object.hasOwn(bucket,key)){const value=scopedValue(bucket[key],accountUuid,organizationUuid);if(value!==undefined)result.epitaxyPrefs[key]=value}
 if(Object.hasOwn(bucket,'dframe-local-slice')){const raw=bucket['dframe-local-slice'];let value=raw;try{if(typeof raw==='string')value=JSON.parse(raw)}catch{}if(object(value)){const selected={};for(const key of ['pinnedOrder','homeProjectsPinnedOrder'])if(Array.isArray(value[key])&&value[key].every(item=>typeof item==='string'))selected[key]=structuredClone(value[key]);result.epitaxyPrefs['dframe-local-slice']=typeof raw==='string'?JSON.stringify(selected):selected}}
 return result
}
function readUiPreferences(profile,scope={}){const file=path.join(profile,'claude_desktop_config.json');if(!fs.existsSync(file))return {epitaxyPrefs:{}};return selectUiPreferences(JSON.parse(fs.readFileSync(file,'utf8')),scope)}
module.exports={readUiPreferences,selectUiPreferences}
