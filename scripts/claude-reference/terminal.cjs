const {spawn}=require('node:child_process')
const fs=require('node:fs'),path=require('node:path'),{StringDecoder}=require('node:string_decoder')
const helper=String.raw`
import os,sys,pty,selectors,json,base64,fcntl,termios,struct,signal
cwd,shell=sys.argv[1:3]
pid,master=pty.fork()
if pid==0:
 os.chdir(cwd);os.environ['TERM']='xterm-256color';os.execv(shell,[shell,'-l'])
def size(cols,rows):
 fcntl.ioctl(master,termios.TIOCSWINSZ,struct.pack('HHHH',rows,cols,0,0))
size(int(sys.argv[3]),int(sys.argv[4]))
sel=selectors.DefaultSelector();sel.register(master,selectors.EVENT_READ);sel.register(sys.stdin.fileno(),selectors.EVENT_READ)
buffer=b''
print(json.dumps({'ready':True}),flush=True)
try:
 busy=None
 while True:
  current=os.tcgetpgrp(master)!=pid
  if current!=busy: busy=current;print(json.dumps({'busy':busy}),flush=True)
  for key,_ in sel.select(.5):
   if key.fd==master:
    try: data=os.read(master,65536)
    except OSError: data=b''
    if not data: sys.exit(0)
    print(json.dumps({'data':base64.b64encode(data).decode()}),flush=True)
   else:
    data=os.read(sys.stdin.fileno(),65536)
    if not data: sys.exit(0)
    buffer+=data
    while b'\n' in buffer:
     line,buffer=buffer.split(b'\n',1);message=json.loads(line)
     if 'data' in message: os.write(master,base64.b64decode(message['data']))
     elif 'cols' in message: size(message['cols'],message['rows'])
     elif message.get('close'): sys.exit(0)
finally:
 try: os.killpg(pid,signal.SIGHUP)
 except ProcessLookupError: pass
 os.close(master)
`
class Terminals {
 constructor({dataset,emit,command}){this.dataset=dataset;this.emit=emit;this.command=command||['/opt/homebrew/bin/python3','/usr/bin/python3'].find(file=>fs.existsSync(file))||'python3';this.terminals=new Map()}
 async start(key,cols=80,rows=24,_reason,cwd){
  this.dimensions(cols,rows)
  let existing=this.terminals.get(key)
  if(existing)return {ok:true,shell:existing.shell,buffered:existing.buffer,cols:existing.cols,rows:existing.rows}
  const session=this.dataset.sessions.find(row=>key===row.sessionId||key.startsWith(row.sessionId+':')||key.startsWith(row.sessionId+'_'))
  if(!session)throw Error('Terminal session is not in this workspace')
  cwd=path.resolve(cwd||session.cwd);if(!fs.statSync(cwd).isDirectory())throw Error('Terminal folder is unavailable')
  const shell=process.env.SHELL||'/bin/sh',child=spawn(this.command,['-u','-c',helper,cwd,shell,String(cols),String(rows)],{env:process.env,stdio:['pipe','pipe','pipe']})
  const record={child,shell: path.basename(shell),cols,rows,buffer:'',pending:'',busy:false,decoder:new StringDecoder('utf8')};this.terminals.set(key,record)
  return new Promise((resolve,reject)=>{
   let ready=false;const timeout=setTimeout(()=>{child.kill();reject(Error('Terminal did not become ready'))},10000)
   child.stdout.setEncoding('utf8');child.stdout.on('data',text=>{
    record.pending+=text
    for(;;){const end=record.pending.indexOf('\n');if(end<0)break;const line=record.pending.slice(0,end);record.pending=record.pending.slice(end+1);let row;try{row=JSON.parse(line)}catch{continue}
     if(row.ready){ready=true;clearTimeout(timeout);resolve({ok:true,shell:record.shell,cols,rows})}
     if('busy' in row)record.busy=row.busy
     if(row.data){const data=record.decoder.write(Buffer.from(row.data,'base64'));record.buffer=(record.buffer+data).slice(-2*1024*1024);this.emit({suffix:'LocalSessions_$_onShellPtyEvent',args:[{type:'shell_pty_data',sessionId:key,data}]})}
    }
   })
   child.stdin.on('error',()=>{})
   child.on('error',error=>{clearTimeout(timeout);this.terminals.delete(key);reject(error)})
   child.on('exit',code=>{clearTimeout(timeout);this.terminals.delete(key);if(!ready)reject(Error('Terminal helper exited before becoming ready'));this.emit({suffix:'LocalSessions_$_onShellPtyEvent',args:[{type:'shell_pty_close',sessionId:key,reason:code===0?undefined:String(code)}]})})
  })
 }
 dimensions(cols,rows){if(!Number.isInteger(cols)||!Number.isInteger(rows)||cols<1||rows<1||cols>512||rows>512)throw Error('Invalid terminal dimensions')}
 write(key,data){const record=this.terminals.get(key);if(!record)throw Error('Terminal is not running');record.child.stdin.write(JSON.stringify({data:Buffer.from(data).toString('base64')})+'\n');return null}
 resize(key,cols,rows){this.dimensions(cols,rows);const record=this.terminals.get(key);if(!record)return null;record.cols=cols;record.rows=rows;record.child.stdin.write(JSON.stringify({cols,rows})+'\n');return null}
 stop(key){const record=this.terminals.get(key);if(record){record.child.stdin.end(JSON.stringify({close:true})+'\n')}return null}
 dispose(){for(const key of this.terminals.keys())this.stop(key)}
}
module.exports={Terminals}
