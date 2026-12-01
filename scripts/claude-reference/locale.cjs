const fs=require('node:fs'),path=require('node:path')
function loadLocale(root,locale='en-US'){
 if(!/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(locale))throw Error('Invalid locale identifier')
 const messages={},loaded=[]
 if(root)for(const relative of ['vendor/resources','vendor/frontend/i18n','vendor/frontend/i18n/dynamic']){const file=path.join(root,relative,locale+'.json');if(!fs.existsSync(file))continue;const catalog=JSON.parse(fs.readFileSync(file,'utf8'));if(!catalog||typeof catalog!=='object'||Array.isArray(catalog))throw Error('Invalid locale catalog: '+relative);for(const [id,value]of Object.entries(catalog))if(typeof value==='string'||Array.isArray(value))messages[id]=value;loaded.push(file)}
 if(root&&!loaded.length&&locale!=='en-US')return loadLocale(root,'en-US')
 const gated=loadGatedLocale(root,locale);if(gated)Object.assign(messages,gated.messages)
 return {locale,messages}
}
function loadGatedLocale(root,locale='en-US'){if(!root)return null;if(!/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(locale))throw Error('Invalid locale identifier');const file=path.join(root,'vendor','frontend','i18n','secret',locale+'.json');if(!fs.existsSync(file))return null;const data=JSON.parse(fs.readFileSync(file,'utf8'));if(data.locale!==locale||!data.messages||typeof data.messages!=='object')return null;return {locale,messages:Object.fromEntries(Object.entries(data.messages).filter(([key,value])=>/^(?:secret|dynamic):[A-Za-z0-9+/_=-]+$/.test(key)&&(typeof value==='string'||Array.isArray(value)))),gates:(data.gates||[]).filter(value=>typeof value==='string')}}
module.exports={loadLocale,loadGatedLocale}
