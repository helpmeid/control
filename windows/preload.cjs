const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('controlHost',Object.freeze({
  prepare:()=>ipcRenderer.invoke('control:prepare'),
  start:()=>ipcRenderer.invoke('control:start'),
  input:event=>ipcRenderer.send('control:input',event),
  stop:()=>ipcRenderer.send('control:stop'),
  onStop:callback=>ipcRenderer.on('control:stopped',()=>callback())
}));
