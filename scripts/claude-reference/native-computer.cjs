'use strict'
const path=require('node:path')

// The installed binding is lazy: loading unrelated Swift groups can initialize
// tray, VM and credential services. Only access computerUse after explicit opt-in.
function createNativeComputer({root,load,permissions=()=>({}),platform=process.platform}={}){
 let enabled=false,binding;const grants=new Set()
 const get=()=>{if(!enabled)throw Error('Computer use is disabled');if(platform!=='darwin')throw Error('App-scoped computer use requires macOS');const p=permissions();if(p.accessibility!=='granted'||p.screenRecording!=='granted')throw Error('Accessibility and screen recording permissions are required');if(!binding){const module=load?load():require(path.join(root,'vendor','desktop','node_modules','@ant','claude-swift','js','index.js'));binding=module.computerUse?.appScoped;if(!binding)throw Error('The installed app-scoped computer binding is unavailable')}return binding}
 const checkBundle=bundle=>{if(typeof bundle!=='string'||!grants.has(bundle))throw Error('Application has not been granted computer access')}
 function grant(bundle){if(typeof bundle!=='string'||!/^[-A-Za-z0-9]+(?:\.[-A-Za-z0-9]+)+$/.test(bundle))throw Error('Invalid application bundle identifier');grants.add(bundle)}
 async function checked(bundle,windowId){checkBundle(bundle);if(!Number.isInteger(windowId)||windowId<=0)throw Error('Invalid window identifier');const b=get(),owner=await b.windowOwner(windowId);if(owner?.bundleId!==bundle)throw Error('Window belongs to a different application');return b}
 async function screenshot(bundle,windowId){const b=await checked(bundle,windowId);return b.captureWindow(bundle,windowId,1280,undefined,undefined,undefined,true)}
 const point=value=>value&&Number.isFinite(value.x)&&Number.isFinite(value.y)&&Math.abs(value.x)<=100000&&Math.abs(value.y)<=100000
 async function action(bundle,windowId,x,y,action){if(!point({x,y}))throw Error('Invalid computer coordinates');if(!action||!['click','key','type','drag','scroll'].includes(action.kind))throw Error('Unsupported computer action');let input
 if(action.kind==='type'){if(typeof action.text!=='string'||action.text.length>100000)throw Error('Invalid typed text');input={kind:'type',text:action.text}}
 if(action.kind==='click'){if(action.button&&!['left','right'].includes(action.button)||action.count!==undefined&&(!Number.isInteger(action.count)||action.count<1||action.count>3))throw Error('Invalid click');input={kind:action.button==='right'?'rclick':'click',count:action.count||1}}
 if(action.kind==='key'){if(typeof action.keyName!=='string'||!action.keyName||action.keyName.length>64||action.modifiers!==undefined&&(!Array.isArray(action.modifiers)||action.modifiers.some(v=>!['cmd','shift','option','ctrl','fn'].includes(v))))throw Error('Invalid key action');input={kind:'key',keyName:action.keyName,modifiers:action.modifiers||[]}}
 if(action.kind==='drag'){if(!point(action.toWindowPt)||action.viaWindowPts!==undefined&&(!Array.isArray(action.viaWindowPts)||action.viaWindowPts.length>100||!action.viaWindowPts.every(point)))throw Error('Invalid drag points');input={kind:'drag',toWinLocalPt:action.toWindowPt,...action.viaWindowPts&&{viaWinLocalPts:action.viaWindowPts}}}
 if(action.kind==='scroll'){if(!Number.isFinite(action.dx)||!Number.isFinite(action.dy)||Math.abs(action.dx)>100000||Math.abs(action.dy)>100000)throw Error('Invalid scroll');input={kind:'scroll',dx:Math.round(action.dx),dy:Math.round(action.dy),ticks:1}}
 const b=await checked(bundle,windowId);return b.probe(bundle,windowId,x,y,JSON.stringify(input),false,'focused')}
 return {enable(value){enabled=!!value;if(!enabled){grants.clear();binding=undefined}},grant,revoke:bundle=>grants.delete(bundle),listWindows:bundle=>{checkBundle(bundle);return get().listWindows(bundle)},screenshot,action,status:()=>({enabled,grantedApplications:[...grants],platformSupported:platform==='darwin',macOSExecutionVerified:false})}
}
module.exports={createNativeComputer}
