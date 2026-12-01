const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const escape=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]))
// Window intent broker shared by browser panels and Electron windows. Preview content
// runs under a sandbox and never receives the main window's privileged preload.
function createSecondary({emit=()=>{},roots=[]}={}) {
  const entries=new Map()
  function open(intent) {
    const id=crypto.randomUUID();let value={...intent,id}
    if(intent.path){const real=fs.realpathSync(intent.path);if(!roots.some(root=>{let base;try{base=fs.realpathSync(root)}catch{return false}return real===base||real.startsWith(base+path.sep)}))throw Error('Preview is outside configured roots');value.path=real}
    if(intent.url){const url=new URL(intent.url);if(!['https:','http:'].includes(url.protocol))throw Error('Only HTTP browser previews are supported');value.url=url.href}
    entries.set(id,value);emit({suffix:'reference_$_openSecondary',args:[{id,type:intent.type,url:'/__reference/secondary/'+id}]});return {id,url:'/__reference/secondary/'+id}
  }
  function close(id){if(entries.delete(id)){emit({suffix:'reference_$_closeSecondary',args:[id]});return true}return false}
  function serve(id){const entry=entries.get(id);if(!entry)return {status:404,body:'Preview closed'}
    if(entry.url)return {status:200,body:`<!doctype html><meta charset="utf-8"><title>Browser</title><a href="${escape(entry.url)}" target="_blank" rel="noopener">Open in browser</a><iframe sandbox="allow-scripts allow-forms" referrerpolicy="no-referrer" src="${escape(entry.url)}" style="border:0;width:100%;height:95vh"></iframe>`,headers:{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; frame-src https: http:; style-src 'unsafe-inline'"}}
    let current;try{current=fs.realpathSync(entry.path)}catch{return {status:404,body:'Preview file no longer exists'}}
    if(current!==entry.path)return {status:403,body:'Preview file changed location'}
    const stat=fs.statSync(entry.path)
    if(stat.isDirectory()){const names=fs.readdirSync(entry.path);return {status:200,body:`<!doctype html><meta charset="utf-8"><title>${escape(path.basename(entry.path))}</title><h1>${escape(entry.path)}</h1><ul>${names.map(name=>'<li>'+escape(name)+'</li>').join('')}</ul>`,headers:{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'"}}}
    if(stat.size>20*1024*1024)return {status:413,body:'Preview exceeds 20 MiB'}
    const extension=path.extname(entry.path).toLowerCase(),bytes=fs.readFileSync(entry.path)
    const types={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.pdf':'application/pdf','.svg':'image/svg+xml','.html':'text/html; charset=utf-8','.htm':'text/html; charset=utf-8'}
    if(types[extension])return {status:200,body:bytes,headers:{'Content-Type':types[extension],'Content-Security-Policy':"sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'"}}
    return {status:200,body:`<!doctype html><meta charset="utf-8"><title>${escape(path.basename(entry.path))}</title><pre style="white-space:pre-wrap">${escape(bytes.toString('utf8'))}</pre>`,headers:{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'"}}
  }
  return {open,close,serve,entries,dispose(){entries.clear()}}
}
module.exports={createSecondary}
// Serves the original renderer's public MessageChannel contract from a separate
// loopback origin. User HTML runs in an additional opaque sandbox iframe.
function artifactRenderer() {
  return `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;width:100%;overflow:hidden}iframe{border:0;width:100%;height:100%}</style><iframe id="content" sandbox="allow-scripts allow-forms allow-downloads"></iframe><script>
  const parameters=new URLSearchParams(location.search),requested=parameters.get('parentOrigin');let parentOrigin;
  try{const u=new URL(requested);if(u.protocol==='app:'&&u.hostname==='localhost'&&!u.port)parentOrigin='app://localhost';else{if(!['localhost','127.0.0.1'].includes(u.hostname)||u.protocol!=='http:')throw Error('Invalid parent');parentOrigin=u.origin}}catch{throw Error('A loopback parent origin is required')}
  const prefix='anthropic.claude.usercontent.sandbox.',empty={'@type':'type.googleapis.com/google.protobuf.Empty'};let port,ready=false,sequence=0;
  const send=message=>port?port.postMessage(message):parent.postMessage(message,parentOrigin);
  const request=(method,payload=empty)=>send({channel:'request',method:prefix+method,requestId:'local-'+(++sequence),payload});
  function receive(message){if(!message||message.channel!=='request')return;const payload=message.payload||{},method=message.method;
    if(method===prefix+'SetContent'){
      const frame=document.getElementById('content'),content=payload.content,type=String(payload.type||'');
      frame.onload=()=>request('DOMContentLoaded');
      if(typeof content==='string'&&(type.toLowerCase().includes('html')||/^\\s*(?:<!doctype|<html|<h[1-6]|<div|<svg)/i.test(content)))frame.srcdoc=content;
      else if(typeof content==='string'){const escaped=content.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));frame.srcdoc='<pre style="white-space:pre-wrap;font:14px monospace">'+escaped+'</pre>'}
      else if(content instanceof ArrayBuffer)frame.src=URL.createObjectURL(new Blob([content],{type:type.startsWith('image/')?type:'application/pdf'}));
      send({channel:'response',requestId:message.requestId,status:200,payload:empty});return
    }
    if(method===prefix+'SetPreviewCommentMode'||method===prefix+'PostHostMessage'){send({channel:'response',requestId:message.requestId,status:200,payload:empty});return}
    send({channel:'response',requestId:message.requestId,status:501,payload:{error:'This independent preview does not implement '+method}})
  }
  addEventListener('message',event=>{if(event.source!==parent||event.origin!==parentOrigin)return;if(event.data?.type==='__sandbox_handshake__'&&event.ports[0]){port=event.ports[0];port.onmessage=e=>receive(e.data);port.start();ready=true;request('ReadyForContent');return}receive(event.data)});
  parent.postMessage({type:'__sandbox_handshake_request__'},parentOrigin);
  </script>`
}
module.exports.artifactRenderer=artifactRenderer
