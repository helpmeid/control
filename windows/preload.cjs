const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('controlHost',Object.freeze({
  issueChallenge:metadata=>ipcRenderer.invoke('control:challenge',metadata),
  verifyProof:message=>ipcRenderer.invoke('control:verify',message),
  trustedList:()=>ipcRenderer.invoke('control:trusted-list'),
  revoke:key=>ipcRenderer.invoke('control:revoke',key),
  onTrustChanged:callback=>ipcRenderer.on('control:trust-changed',()=>callback()),
  onTrustError:callback=>ipcRenderer.on('control:trust-error',()=>callback()),
  prepare:minutes=>ipcRenderer.invoke('control:prepare',minutes),
  start:()=>ipcRenderer.invoke('control:start'),
  input:event=>ipcRenderer.send('control:input',event),
  pause:()=>ipcRenderer.send('control:pause'),
  resume:()=>ipcRenderer.invoke('control:resume'),
  stop:()=>ipcRenderer.send('control:stop'),
  onMouseLock:callback=>ipcRenderer.on('control:mouse-lock',(_event,value)=>callback(value)),
  onStop:callback=>ipcRenderer.on('control:stopped',()=>callback())
}));

