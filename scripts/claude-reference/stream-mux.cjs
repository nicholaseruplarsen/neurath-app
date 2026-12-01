const crypto=require('node:crypto')
// Claude's hosted HTTP/2 supports many simultaneous SSE requests. A loopback
// HTTP/1 server needs one multiplexed connection to preserve that behavior.
function createStreamMux({workspace,emit}){
 const streams=new Map()
 async function subscribe({id,client,url}){
  if(!/^[\w-]{1,100}$/.test(id||'')||!/^[\w-]{1,100}$/.test(client||''))throw Error('Invalid stream identity')
  const location=new URL(url,'http://local')
  if(!/^\/v1\//.test(location.pathname)||!/(?:messages|events)\/stream$/.test(location.pathname))throw Error('Unsupported stream path')
  if(streams.has(id))throw Error('Stream identity is already subscribed')
  const record={client,reader:null,cancelled:false};streams.set(id,record)
  let result;try{result=await workspace.api(location.pathname,'GET',{},undefined,location.searchParams)}catch(error){if(streams.get(id)===record)streams.delete(id);throw error}
  if(!result.stream){if(streams.get(id)===record)streams.delete(id);return {status:result.status,body:result.body}}
  const reader=result.stream.getReader();record.reader=reader
  if(record.cancelled){await reader.cancel();return {status:result.status,stream:true}}
  // Emit only to the source page, never to another browser tab's subscribers.
  Promise.resolve().then(async()=>{try{for(;;){const {done,value}=await reader.read();if(done)break;emit({suffix:'reference_$_stream',args:[{id,chunk:Buffer.from(value).toString('base64')}]},client)}emit({suffix:'reference_$_stream',args:[{id,done:true}]},client)}catch(error){emit({suffix:'reference_$_stream',args:[{id,error:error.message}]},client)}finally{if(streams.get(id)===record)streams.delete(id)}})
  return {status:result.status,stream:true}
 }
 function cancel(id,client){const record=streams.get(id);if(!record||record.client!==client)return false;streams.delete(id);record.cancelled=true;record.reader?.cancel().catch(()=>{});return true}
 function closeClient(client){for(const [id,record]of streams)if(record.client===client)cancel(id,client)}
 return {subscribe,cancel,closeClient,dispose(){for(const [id,record]of streams)cancel(id,record.client)}}
}
function streamClientSource(){return `(()=>{
 const request=window.fetch.bind(window),client=crypto.randomUUID(),controllers=new Map(),listeners=new Set();
 const events=new EventSource('/__reference/events?client='+client);let connected;
 const ready=new Promise(resolve=>connected=resolve);events.onopen=()=>connected();
 events.onmessage=e=>{const frame=JSON.parse(e.data);if(frame.suffix==='reference_$_stream'){const row=frame.args[0],controller=controllers.get(row.id);if(controller){if(row.error){controller.error(Error(row.error));controllers.delete(row.id)}else if(row.done){controller.close();controllers.delete(row.id)}else controller.enqueue(Uint8Array.from(atob(row.chunk),c=>c.charCodeAt(0)))}}else for(const listener of listeners)listener(frame)};
 events.onerror=()=>{for(const controller of controllers.values())try{controller.error(Error('Local stream connection interrupted'))}catch{}controllers.clear()};
 window.claudeReferenceBus={listen:fn=>{listeners.add(fn);return ()=>listeners.delete(fn)}};
 window.fetch=async(input,options)=>{
  const url=new URL(typeof input==='string'?input:input.url,location.href);
  if(url.origin!==location.origin||!/^\\/v1\\//.test(url.pathname)||!/(messages|events)\\/stream$/.test(url.pathname))return request(input,options);
  await ready;const id=crypto.randomUUID();let controller;
  const cancel=()=>{controllers.delete(id);request('/__reference/stream/cancel',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,client})}).catch(()=>{})};
  const stream=new ReadableStream({start:value=>{controller=value;controllers.set(id,value)},cancel});
  const signal=options?.signal||(input instanceof Request?input.signal:undefined);
  if(signal?.aborted){cancel();throw new DOMException('Aborted','AbortError')}
  signal?.addEventListener('abort',()=>{try{controller.error(new DOMException('Aborted','AbortError'))}catch{}cancel()},{once:true});
  let data;try{data=await request('/__reference/stream/subscribe',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,client,url:url.pathname+url.search}),signal}).then(r=>r.json())}catch(error){cancel();throw error}
  if(!data.stream){cancel();return new Response(data.status===204?null:JSON.stringify(data.body),{status:data.status,headers:{'Content-Type':'application/json'}})}
  return new Response(stream,{status:data.status,headers:{'Content-Type':'text/event-stream'}})
 };
 addEventListener('pagehide',()=>{events.close();controllers.clear()});
})();`}
module.exports={createStreamMux,streamClientSource}
