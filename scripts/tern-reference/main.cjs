const {app,BrowserWindow,ipcMain}=require('electron')
const fs=require('node:fs'),path=require('node:path')
const {Native}=require('./native.cjs'),{populate}=require('./cli.cjs')
let native,queue=Promise.resolve()
app.whenReady().then(async()=>{
  if(process.env.TERN_COMPARE_ONLY==='1'){new BrowserWindow({show:false});return}
  native=await new Native(__dirname).start();await populate(native,__dirname)
  const win=new BrowserWindow({width:1440,height:960,show:process.env.TERN_REFERENCE_VISIBLE!=='0',webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}})
  const capture=()=>{const r=native.command('shot viewer');return {png:fs.readFileSync(r.png).toString('base64'),state:native.command('state')}}
  ipcMain.handle('tern-frame',()=>capture())
  ipcMain.handle('tern-command',(_event,command)=>{
    // Renderer supplies only interaction/scenario commands; never an arbitrary shell API.
    if(typeof command!=='string'||command.includes('\n')||! /^(click|dblclick|move|wheel|key|type|prefs|palette|context|layout|tabs|themes|files|inbox|peek|sessions|interface-style|carly|devtools|target|css)\b/.test(command))throw Error('Unsupported template command')
    queue=queue.catch(()=>{}).then(()=>{native.command(command);return capture()});return queue
  })
  await win.loadFile(path.join(__dirname,'viewer.html'))
}).catch(async e=>{console.error(e);if(native)await native.close();app.exit(1)})
app.on('window-all-closed',()=>app.quit())
let closing=false
app.on('before-quit',event=>{if(native&&!closing){event.preventDefault();closing=true;native.close().finally(()=>app.quit())}})
