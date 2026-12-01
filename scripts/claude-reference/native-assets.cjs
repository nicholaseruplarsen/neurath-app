const fs=require('node:fs'),path=require('node:path')
function copyNativeAssets(resources,output){
 const names=['TrayIconTemplate.png','TrayIconTemplate@2x.png','TrayIconTemplate@3x.png','TrayIconTemplate-Dark.png','TrayIconTemplate-Dark@2x.png','TrayIconTemplate-Dark@3x.png','TrayIconLinux.png','TrayIconLinux-Dark.png','Tray-Win32.ico','Tray-Win32-Dark.ico'],target=path.join(output,'native-assets');fs.mkdirSync(target,{recursive:true});const copied=[]
 for(const name of names)if(fs.existsSync(path.join(resources,name))){fs.copyFileSync(path.join(resources,name),path.join(target,name));copied.push(name)}
 // REA can represent ASAR-unpacked entries without their adjacent binary bodies.
 const swift=path.join(resources,'app.asar.unpacked','node_modules','@ant','claude-swift');if(fs.existsSync(swift))fs.cpSync(swift,path.join(output,'vendor','desktop','node_modules','@ant','claude-swift'),{recursive:true})
 return copied
}
module.exports={copyNativeAssets}
