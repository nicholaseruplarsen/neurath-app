const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
function acquireRuntime(root){
 const file=path.join(root,'.replica-runtime.lock'),token=crypto.randomUUID()
 for(let attempt=0;attempt<2;attempt++){
  try{const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify({pid:process.pid,token,startedAt:new Date().toISOString()}))}finally{fs.closeSync(fd)}return ()=>{try{if(JSON.parse(fs.readFileSync(file,'utf8')).token===token)fs.unlinkSync(file)}catch{}}}catch(error){if(error.code!=='EEXIST')throw error}
  let owner,stat;try{stat=fs.lstatSync(file);if(stat.isSymbolicLink())throw Error('Unexpected replica runtime lock');owner=JSON.parse(fs.readFileSync(file,'utf8'))}catch{throw Error('The replica runtime lock cannot be read safely: '+file)}
  if(!Number.isInteger(owner.pid)||owner.pid<1)throw Error('Invalid replica runtime lock: '+file)
  let alive=true;try{process.kill(owner.pid,0)}catch(error){if(error.code==='ESRCH')alive=false;else throw error}
  if(alive)throw Error('Claude Replica workspace is already open (process '+owner.pid+'). Close its other app or browser server before opening another host.')
  const current=fs.lstatSync(file);if(current.ino===stat.ino&&current.mtimeMs===stat.mtimeMs)fs.unlinkSync(file)
 }
 throw Error('Unable to acquire the replica workspace lock')
}
module.exports={acquireRuntime}
