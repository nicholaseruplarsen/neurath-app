const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const { spawn, execFileSync } = require('node:child_process')
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
class Native {
  constructor(root) { this.root = root; const ref=JSON.parse(fs.readFileSync(path.join(root,'reference.json'),'utf8')); this.binary = path.join(root, ref.binary.localPath || 'vendor/Tern.app/Contents/MacOS/tern'); this.tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-reference-')); this.socket = path.join(this.tmp, 'control.sock') }
  async start() {
    fs.mkdirSync(path.join(this.root, 'frames'), {recursive:true})
    this.child = spawn(this.binary, ['serve', '--control', this.socket, '--out', path.join(this.root, 'frames'), '--dir', this.tmp], {env:{...process.env, TERN_CONFIG_DIR:path.join(this.tmp,'profile'), TERN_DAEMON_SOCKET:path.join(this.tmp,'daemon.sock'), STENCIL_LOG_DIR:path.join(this.tmp,'logs'), SHELL:'/bin/zsh', ZDOTDIR:this.tmp, HARNESS_DEMO:'1'}, stdio:['ignore','ignore','pipe']})
    this.errors=''; this.child.stderr.on('data', data => { this.errors+=data }); this.child.on('error', error => { this.errors+=error.message })
    for (let i=0;i<200;i++) { if(fs.existsSync(this.socket)) { this.command('size 1440 900 1'); return this }; if(this.child.exitCode!==null||this.child.signalCode) { await this.close(); throw Error(this.errors||'Native renderer exited') }; await pause(50) }
    await this.close(); throw Error('Native renderer did not start: '+this.errors)
  }
  command(command) {
    let raw
    try {raw=execFileSync(this.binary,['ctl','--control',this.socket,command],{encoding:'utf8',timeout:30000,maxBuffer:30*1024*1024,stdio:['ignore','pipe','pipe']})} catch(e) {let reason=e.stderr?.toString()||e.code||e.signal||e.message;try{reason=JSON.parse(e.stdout?.toString()).error||reason}catch{}throw Error(command+': '+reason+'; renderer: '+this.errors)}
    const reply=JSON.parse(raw); if(!reply.ok) throw Error(reply.error||raw); return reply
  }
  async close() {
    if(this.child && this.child.exitCode===null) {
      try {this.command('quit')} catch {this.child.kill()}
      for(let i=0;i<100&&this.child.exitCode===null;i++) await pause(20)
      if(this.child.exitCode===null) this.child.kill('SIGKILL')
    }
    if(this.errors)fs.writeFileSync(path.join(this.root,'evidence/runtime.log'),this.errors)
    fs.rmSync(this.tmp,{recursive:true,force:true})
  }
}
module.exports={Native}
