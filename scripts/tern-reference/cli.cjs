#!/usr/bin/env node
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto')
const {execFileSync}=require('node:child_process')
const {Native}=require('./native.cjs')
const hash=data=>crypto.createHash('sha256').update(data).digest('hex')
const json=(file,data)=>fs.writeFileSync(file,JSON.stringify(data,null,2))
const quote=s=>JSON.stringify(String(s))
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
async function extract(root, app='/Applications/Tern.app') {
  fs.mkdirSync(path.join(root,'vendor/css'),{recursive:true});fs.mkdirSync(path.join(root,'evidence'),{recursive:true})
  const source=path.join(app,'Contents/MacOS/tern'), digest=hash(fs.readFileSync(source))
  const bundle=path.join(root,'vendor','Tern-'+digest.slice(0,16)+'.app'), binary=path.join(bundle,'Contents/MacOS/tern')
  if(!fs.existsSync(bundle))execFileSync('/usr/bin/ditto',[app,bundle])
  if(hash(fs.readFileSync(source))!==hash(fs.readFileSync(binary))) throw Error('App changed while copying; retry extraction')
  const assets=JSON.parse(execFileSync('python3',[path.join(__dirname,'extract.py'),binary,path.join(root,'vendor/css')],{encoding:'utf8'}))
  const version=execFileSync(binary,['--version'],{encoding:'utf8'}).trim()
  const help=execFileSync(binary,['help','dev'],{encoding:'utf8'});fs.writeFileSync(path.join(root,'evidence/help.txt'),help)
  // Frozen copy is the inspection subject, avoiding installed-app update races.
  const rea=execFileSync('npx',['-y','rea-agents@6.4.0','inspect-macho',binary,'--format','json'],{encoding:'utf8',maxBuffer:20*1024*1024})
  fs.writeFileSync(path.join(root,'evidence/rea-macho.json'),rea)
  for(const name of ['cli.cjs','native.cjs','extract.py','main.cjs','preload.cjs','viewer.html','README.md']) fs.copyFileSync(path.join(__dirname,name),path.join(root,name))
  fs.cpSync(path.join(__dirname,'scenarios'),path.join(root,'scenarios'),{recursive:true})
  json(path.join(root,'package.json'),{name:'tern-reference-template',private:true,version:'1.0.0',main:'main.cjs',scripts:{start:'electron .',capture:'node cli.cjs capture .',import:'node cli.cjs import .',compare:'node cli.cjs compare .'},devDependencies:{electron:'44.7.0','@playwright/test':'1.64.0'}})
  json(path.join(root,'reference.json'),{version,extractedAt:new Date().toISOString(),binary:{source,localPath:path.relative(root,binary),sha256:hash(fs.readFileSync(binary))},assets,limits:['Native reference uses the frozen original executable, not recovered Rust source.','HTML tree exports omit native terminal painting, SVG paths and custom drawing.','Headless OS integrations and network/account behavior differ from production.']})
  console.log(JSON.stringify({root,version,sheets:assets.length}))
}
function importData(root, app='/Applications/Tern.app') {
  // Only read-only commands contact the user's daemon. Never copy daemon.state,
  // auth stores, plugins, shell startup commands or the live socket.
  const binary=path.join(app,'Contents/MacOS/tern')
  const listing=JSON.parse(execFileSync(binary,['ls','--json'],{encoding:'utf8',timeout:10000,maxBuffer:10*1024*1024}))
  const blocks=[]
  for(const session of listing.sessions||[]) for(const tab of session.tabs||[]) for(const block of tab.blocks||[]) {
    let text=null,error=null
    try { text=execFileSync(binary,['capture',String(block.id),'--scrollback','--surfaces'],{encoding:'utf8',timeout:10000,maxBuffer:10*1024*1024,stdio:['ignore','pipe','pipe']}) } catch(e) {error=e.stderr?.toString().trim()||e.message}
    if(block.file&&/^note:[a-f0-9]+$/.test(block.file)) {
      const note=path.join(process.env.HOME,'Library/Application Support/Tern/notes',block.file.slice(5)+'.md')
      if(fs.existsSync(note)){text=fs.readFileSync(note,'utf8');error=null}
    }
    blocks.push({session:session.name,tab:tab.number,title:tab.name||block.title,cwd:block.cwd,id:block.id,file:block.file||null,text,error})
  }
  const settingsPath=path.join(process.env.HOME,'Library/Application Support/Tern/settings.json')
  const settings=fs.existsSync(settingsPath)?JSON.parse(fs.readFileSync(settingsPath,'utf8')):{}
  const dataset={importedAt:new Date().toISOString(),listing,blocks,settings};json(path.join(root,'dataset.json'),dataset)
  console.log(JSON.stringify({sessions:listing.sessions?.length,blocks:blocks.length,captured:blocks.filter(b=>b.text!==null).length}))
  return dataset
}
async function populate(native,root) {
  const file=path.join(root,'dataset.json');if(!fs.existsSync(file)) return
  const data=JSON.parse(fs.readFileSync(file,'utf8'))
  if(data.settings.theme==='Dark') native.command('appearance dark')
  // Rebuild tab/block relationships from read-only metadata. Every file is a
  // local snapshot copy; history supplies output, never executable commands.
  let tabIndex=0;const jobs=[]
  for(const session of data.listing.sessions||[]) {
    if(tabIndex) native.command('session new '+quote(session.name))
    else native.command('session rename '+quote(session.name))
    for(const tab of session.tabs||[]) {
      if(tabIndex++) native.command('tab new')
      native.command('rename '+quote(tab.name||tab.blocks?.[0]?.title||'Imported tab'))
      for(let i=0;i<(tab.blocks||[]).length;i++) {
        const block=tab.blocks[i],b=data.blocks.find(row=>row.id===block.id)
        if(b?.file&&b.text!=null) {
          const file=path.join(native.tmp,'note-'+b.id+'.md');fs.writeFileSync(file,b.text)
          native.command('file open '+quote(file)+(i?' split':' tab'))
        }else if(i)native.command('split '+(tab.splits?.Split?.axis==='Column'?'down':'right'))
      }
      jobs.push({index:tabIndex,tab})
    }
  }
  // Paint snapshot output with a fixed cat command, never with a command from
  // history. Unlike native feed, this leaves a real shell prompt ready.
  for(const job of jobs) {
    native.command('key Meta+'+job.index)
    const panes=[]
    const visit=n=>{if((n.class||'').split(' ').includes('tn-pane')&&n.rect&&n.rect[0]>=0&&n.rect[1]>=0&&n.rect[0]<1440&&n.rect[1]<900)panes.push(n);for(const c of n.children||[])visit(c)}
    native.command('tree').tree.forEach(visit)
    for(let i=0;i<job.tab.blocks.length;i++) {
      const b=data.blocks.find(row=>row.id===job.tab.blocks[i].id),pane=panes[i]
      if(!b?.text||b.file||!pane)continue
      const [x,y,w,h]=pane.rect;native.command('click '+(x+w/2)+' '+(y+h/2))
      const feed=path.join(native.tmp,'feed-'+b.id+'.txt');fs.writeFileSync(feed,b.text);native.command('run '+quote('/bin/cat '+quote(feed)));native.command('ready')
    }
  }
  if(tabIndex)native.command('key Meta+1')

}
function exportHtml(tree,layout,name) {
  const declarations=['fontFamily','fontSize','fontWeight','color','backgroundColor','opacity','transform']
  const styles=layout.elements||[];let cursor=0
  function node(n) {
    const tag=/^(script|iframe|style|link)$/i.test(n.tag)?'div':n.tag||'div'
    const found=styles.find((e,i)=>i>=cursor&&e.visible&&e.path.split('>').pop().split(/[.#]/)[0]===tag&&e.rect.every((v,j)=>Math.abs(v-n.rect[j])<.1))
    if(found) cursor=styles.indexOf(found)+1
    const [x,y,w,h]=n.rect||[0,0,0,0]
    const css=`position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;box-sizing:border-box;`+(found?declarations.map(k=>`${k.replace(/[A-Z]/g,c=>'-'+c.toLowerCase())}:${found[k]}`).join(';'):'')
    const attrs=['id','class','title','role','aria-label'].filter(k=>n[k]!=null).map(k=>`${k}="${escape(n[k])}"`).join(' ')
    const children=(n.children||[]).map(node).join('')
    // Flat absolute geometry for editing; export never claims native behavior.
    const text=n.text||n.value||''
    return `<${tag} ${attrs} style="${escape(css)}" ${tag==='button'?'disabled title="Static UI export: use native replay for interaction"':''}>${escape(text)}</${tag}>${children}`
  }
  return '<!doctype html><meta charset="utf-8"><title>'+escape(name)+' · editable tree export</title><style>body{margin:0;font:13.5px system-ui}button{border:0}svg{pointer-events:none}</style>'+tree.tree.map(node).join('')
}
async function capture(root,output=path.join(root,'captures')) {
  fs.mkdirSync(output,{recursive:true});fs.mkdirSync(path.join(output,'editable'),{recursive:true})
  const native=await new Native(root).start(),coverage=[]
  try {
    const dataset=path.join(root,'dataset.json')
    if(fs.existsSync(dataset)&&JSON.parse(fs.readFileSync(dataset)).settings.theme==='Dark')native.command('appearance dark')
    for(const file of fs.readdirSync(path.join(root,'scenarios')).filter(f=>f.endsWith('.txt')).sort()) {
      for(const line of fs.readFileSync(path.join(root,'scenarios',file),'utf8').split('\n').map(s=>s.trim()).filter(s=>s&&!s.startsWith('#'))) {
        if(line==='import-history'){await populate(native,root);continue}
        if(line.startsWith('shot ')) {
          const name=line.slice(5).trim()
          try {
            const shot=native.command(line),state=native.command('state'),tree=native.command('tree'),layout=JSON.parse(fs.readFileSync(shot.layout,'utf8'))
            fs.copyFileSync(shot.png,path.join(output,name+'.png'));json(path.join(output,name+'.layout.json'),layout);json(path.join(output,name+'.tree.json'),tree);json(path.join(output,name+'.state.json'),state)
            fs.writeFileSync(path.join(output,'editable',name+'.html'),exportHtml(tree,layout,name))
            coverage.push({name,scenario:file,ok:true,size:shot.size,elements:shot.elements})
          }catch(e){coverage.push({name,scenario:file,ok:false,error:e.message})}
        }else {
          try{native.command(line)}catch(e){coverage.push({scenario:file,command:line,ok:false,error:e.message});break}
        }
      }
    }
    json(path.join(output,'menus.json'),native.command('menus'));json(path.join(output,'sheets.json'),native.command('css'))
  }finally{await native.close()}
  json(path.join(output,'coverage.json'),coverage)
  fs.writeFileSync(path.join(output,'index.html'),'<!doctype html><meta charset="utf-8"><title>Tern reference gallery</title><style>body{font:15px system-ui;margin:24px;background:#202022;color:#eee}img{width:100%;border:1px solid #444}a{color:#adc8ff}article{margin-bottom:40px}</style><h1>Tern native reference</h1><p>Original frozen renderer. Editable tree exports have incomplete drawing and behavior; inspect coverage before comparing.</p>'+coverage.map(r=>`<article><h2>${escape(r.name||r.command||r.scenario)}</h2>${r.ok?`<a href="${r.name}.state.json">State</a> · <a href="${r.name}.layout.json">Geometry and tokens</a> · <a href="editable/${r.name}.html">Editable HTML export</a><p><img src="${r.name}.png"></p>`:`<p>${escape(r.error)}</p>`}</article>`).join(''))
  console.log(JSON.stringify({output,captured:coverage.filter(r=>r.ok).length,failures:coverage.filter(r=>!r.ok)}))
  if(coverage.some(r=>!r.ok)) process.exitCode=1
}
async function compare(root,expected,actual,output) {
  if(!expected||!actual||!output)throw Error('compare requires expected actual output directories')
  // Reuse Harness's image comparator through a minimal hidden Electron process.
  const {_electron}=require('@playwright/test')
  const app=await _electron.launch({args:[path.join(root,'main.cjs')],env:{...process.env,TERN_COMPARE_ONLY:'1'}})
  fs.mkdirSync(output,{recursive:true});let report
  try{report=await app.evaluate(({nativeImage},jobs)=>jobs.map(job=>{
    const a=nativeImage.createFromPath(job.expected),b=nativeImage.createFromPath(job.actual),s=a.getSize(),t=b.getSize()
    if(a.isEmpty()||b.isEmpty()||s.width!==t.width||s.height!==t.height)return {name:job.name,error:'Missing image or dimensions differ',expected:s,actual:t}
    const l=a.toBitmap(),r=b.toBitmap(),d=Buffer.from(l);let changed=0
    for(let i=0;i<l.length;i+=4){if([0,1,2,3].some(c=>Math.abs(l[i+c]-r[i+c])>16)){changed++;d[i]=40;d[i+1]=40;d[i+2]=240;d[i+3]=255}}
    return {name:job.name,changedRatio:changed/(s.width*s.height),changedPixels:changed,png:nativeImage.createFromBitmap(d,s).toPNG().toString('base64')}
  }),fs.readdirSync(expected).filter(n=>n.endsWith('.png')).map(name=>({name,expected:path.join(expected,name),actual:path.join(actual,name)})))}finally{await app.close()}
  for(const r of report)if(r.png){fs.writeFileSync(path.join(output,r.name),Buffer.from(r.png,'base64'));delete r.png}
  json(path.join(output,'comparison.json'),report);console.log(JSON.stringify(report));if(report.some(r=>r.error))process.exitCode=1
}
module.exports={extract,importData,populate,capture,compare,exportHtml}
if(require.main===module){const [cmd,dir,...args]=process.argv.slice(2);const root=path.resolve(dir||'~/Desktop/tern-harness/template');Promise.resolve().then(()=>({extract,import:importData,capture,compare}[cmd]||(()=>{throw Error('Usage: cli.cjs extract|import|capture|compare TEMPLATE [arguments]')}))(root,...args)).catch(e=>{console.error(e.stack);process.exitCode=1})}
