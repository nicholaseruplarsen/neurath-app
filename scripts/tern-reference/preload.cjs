const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('tern',{frame:()=>ipcRenderer.invoke('tern-frame'),command:command=>ipcRenderer.invoke('tern-command',command)})
