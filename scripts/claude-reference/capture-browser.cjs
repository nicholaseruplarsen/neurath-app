const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {pathToFileURL}=require('node:url'),capped=()=>import(pathToFileURL(path.join(__dirname,'..','chromium.mjs')).href)
const {serve}=require('./browser.cjs')
const ROUTES=['/new','/epitaxy','/recents','/projects','/artifacts','/settings/general','/settings/capabilities','/settings/account','/settings/data-privacy-controls','/settings/billing','/settings/usage','/settings/connectors','/settings/claude-code','/settings/cowork','/settings/desktop']
async function captureBrowser(root,output,routes=ROUTES){
 fs.mkdirSync(output,{recursive:true})
 const state=fs.mkdtempSync(path.join(os.tmpdir(),'claude-browser-qa-'))
 const runtime=await serve(root,{port:0,stateFile:path.join(state,'workspace-state.json')})
 const browser=await (await capped()).launchChromium({headless:true}),coverage=[]
 try{
  for(const route of routes){
   const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1}),page=await context.newPage(),errors=[]
   page.on('pageerror',error=>errors.push(error.message))
   const name=route.replace(/^\//,'').replace(/[^a-zA-Z0-9_-]/g,'-')||'home'
   try{
    await page.goto(runtime.url+route);await page.waitForFunction(()=>document.body.innerText.trim().length>10);await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(900)
    const text=await page.locator('body').innerText()
    await page.screenshot({path:path.join(output,name+'.png'),animations:'disabled'})
    const row={route,finalPath:new URL(page.url()).pathname,rendered:!/This page ran into a problem|Can’t reach Claude/.test(text),errors,screenshot:name+'.png'}
    coverage.push(row);fs.writeFileSync(path.join(output,name+'.json'),JSON.stringify({...row,text},null,2));console.log((row.rendered?'RENDERED ':'FAILED ')+route)
   }catch(error){coverage.push({route,rendered:false,errors:[...errors,error.message]})}
   finally{await context.close()}
  }
  fs.writeFileSync(path.join(output,'coverage.json'),JSON.stringify(coverage,null,2));fs.writeFileSync(path.join(output,'observations.json'),JSON.stringify(runtime.observations,null,2))
  const escape=text=>String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
  fs.writeFileSync(path.join(output,'index.html'),'<!doctype html><meta charset="utf-8"><title>Claude browser QA</title><style>body{font:15px system-ui;margin:32px;background:#faf9f6}img{width:min(100%,1100px);border:1px solid #ddd}article{margin:32px 0}</style><h1>Latest Claude interface — browser QA</h1><p>Original extracted interface with isolated local services. Rendering alone does not establish feature or pixel parity.</p>'+coverage.map(row=>'<article><h2>'+escape(row.route)+' · '+(row.rendered?'rendered':'failed')+'</h2>'+(row.screenshot?'<img src="'+row.screenshot+'">':'')+'</article>').join(''))
  return coverage
 }finally{await browser.close();await runtime.close();fs.rmSync(state,{recursive:true,force:true})}
}
module.exports={captureBrowser,ROUTES}
