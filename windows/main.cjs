const {app,BrowserWindow,ipcMain,desktopCapturer,dialog,screen,globalShortcut,Menu,net,shell,safeStorage}=require('electron');
const {spawn}=require('node:child_process');
const path=require('node:path');
const {createInterface}=require('node:readline');
const {validate}=require('./input.cjs');
const {createUpdateChecker,launchUpdateRunner}=require('./updates.cjs');
const {startupShortcutPath,hasStartupShortcut,setStartupShortcut}=require('./startup.cjs');
const {createChallengeVerifier,createTrustStore}=require('./trust.cjs');
const {sessionDuration,remainingSession,sessionStatus,pauseDeadline}=require('./session.cjs');
const challenges=createChallengeVerifier();
let trust,verifiedPeer=null,approvedPeer=null,rememberApproved=false,activePeer=null,pausedUntil=0,pauseTimer;
let applyingUpdate=false,win,helper,approvedUntil=0,prepareUntil=0,prepareDuration=0,approvedDuration=0,leaseEndsAt=0,approvedBounds=null,active=false,starting=false,generation=0,lease,rateTime=0,count=0;
const local=e=>win&&!win.isDestroyed()&&e.sender===win.webContents&&e.senderFrame===win.webContents.mainFrame;
function stop(notify=true){
  generation++; clearTimeout(pauseTimer);pausedUntil=0;activePeer=null;challenges.clear();verifiedPeer=null;approvedPeer=null;rememberApproved=false;active=false;approvedUntil=0;prepareUntil=0;prepareDuration=approvedDuration=leaseEndsAt=0;approvedBounds=null;clearTimeout(lease);
  const child=helper;helper=null;
  if(child){try{child.stdin.end(JSON.stringify({type:'release'})+'\n')}catch{}}
  if(win&&!win.isDestroyed()){
    win.setAlwaysOnTop(false);win.setTitle('Control '+app.getVersion());
    if(notify)win.webContents.send('control:stopped');
  }
}
app.whenReady().then(async()=>{
  trust=createTrustStore({file:path.join(app.getPath('userData'),'trusted-devices-v1.bin'),protect:s=>{if(!safeStorage.isEncryptionAvailable())throw Error('Windows account encryption unavailable');return safeStorage.encryptString(s)},unprotect:b=>safeStorage.decryptString(b)});
  win=new BrowserWindow({width:1040,height:800,title:'Control '+app.getVersion(),webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false,webSecurity:true,backgroundThrottling:false}});
  const wc=win.webContents;
  const startupShortcut=startupShortcutPath(app.getPath('appData'));
  const startupEnabled=app.isPackaged&&process.platform==='win32'&&await hasStartupShortcut(startupShortcut);
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-navigate',e=>{e.preventDefault();stop()});
  wc.on('render-process-gone',()=>stop(false));
  win.on('closed',()=>{stop(false);win=null});
  const ses=wc.session;
  // The capture-specific handler below still performs local consent; allow only
  // the trusted app's display permission to reach it (including older Electron's media label).
  ses.setPermissionRequestHandler((requester,permission,callback,details)=>callback(requester===wc&&details.isMainFrame!==false&&(permission==='display-capture'||(permission==='media'&&Array.isArray(details.mediaTypes)&&details.mediaTypes.length===0))));
  ipcMain.handle('control:challenge',(e,metadata)=>{if(!local(e)||starting||applyingUpdate||(active&&(!pausedUntil||Date.now()>=pausedUntil||metadata?.peerKey!==activePeer?.key||metadata?.peerLocator!==activePeer?.locator)))return null;verifiedPeer=null;return challenges.issue(metadata);});
  ipcMain.handle('control:verify',(e,message)=>{if(!local(e)||starting||applyingUpdate||(active&&(!pausedUntil||Date.now()>=pausedUntil)))return false;verifiedPeer=challenges.consume(message);return !!verifiedPeer&&(!active||(verifiedPeer.key===activePeer?.key&&verifiedPeer.locator===activePeer?.locator));});
  ipcMain.handle('control:trusted-list',e=>local(e)?trust.list():[]);
  ipcMain.handle('control:revoke',(e,key)=>{if(!local(e)||active||starting)return false;try{trust.revoke(key);if(verifiedPeer?.key===key)stop(false);return true}catch{return false}});
  ipcMain.handle('control:prepare',(e,minutes)=>{const duration=sessionDuration(minutes);if(!local(e)||!duration||active||starting||applyingUpdate||!verifiedPeer||Date.now()>=verifiedPeer.expires)return false;prepareDuration=duration;prepareUntil=Date.now()+10000;return true});
  ses.setDisplayMediaRequestHandler(async(req,callback)=>{
    approvedUntil=0;approvedDuration=0;
    if(req.frame!==wc.mainFrame||!req.userGesture||!req.videoRequested||active||applyingUpdate)return callback(null);
    const nonce=generation,control=Date.now()<prepareUntil&&prepareDuration>0&&verifiedPeer&&Date.now()<verifiedPeer.expires,person=control?verifiedPeer:null,duration=control?prepareDuration:0;prepareUntil=0;prepareDuration=0;approvedBounds=null;approvedPeer=null;rememberApproved=false;
    try{
      const sources=await desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:0,height:0}});
      const displays=screen.getAllDisplays().map(d=>({display:d,source:sources.find(s=>s.display_id===String(d.id))})).filter(d=>d.source);
      if(!displays.length||nonce!==generation||!win||win.isDestroyed())return callback(null);
      const primary=screen.getPrimaryDisplay().id;
      const durationLabel=duration===Infinity?'Unlimited':duration===30*60000?'30 minutes':(duration/3600000)+' hour'+(duration===3600000?'':'s');
      const labels=displays.map(({display:d},i)=>(control?'Control ':'Share ')+(d.label||'Display '+(i+1))+(d.id===primary?' (primary)':'')+' · '+d.size.width+'×'+d.size.height);
      const result=await dialog.showMessageBox(win,{type:'warning',title:control?(duration===Infinity?'Allow remote control with no time limit?':'Allow remote control for '+durationLabel+'?'):'Share a display?',message:control?'Select a display to share and allow the verified device to use your keyboard and mouse.':'Choose the Windows display to share with the paired device.',detail:(control?'Verified device '+person.locator+'\nFingerprint: '+person.fingerprint+'\nStay at this PC. Press Windows+S on this keyboard to stop immediately (Ctrl+Shift+F12 also works). '+(duration===Infinity?'No automatic time limit while connected. Reconnect is allowed for only 5 minutes after a disconnect.':'A disconnected session may resume from this verified device until the end of this '+durationLabel+' approval. The timer does not reset on reconnect.')+' You can stop at any time. New sessions require local approval.':'Only approve a request you expect.')+(req.audioRequested&&process.platform==='win32'?'\nSystem sound will also be shared (all Windows playback audio, not the microphone).':'\nNo audio will be captured.'),...(control?{checkboxLabel:'Remember this verified device in Windows',checkboxChecked:true}:{}),buttons:['Cancel',...labels],defaultId:0,cancelId:0});
      const selected=displays[result.response-1];
      if(!selected||nonce!==generation||!win||win.isDestroyed())return callback(null);
      if(control){
        const bounds=screen.dipToScreenRect(null,selected.display.bounds);
        if(!bounds||![bounds.x,bounds.y,bounds.width,bounds.height].every(Number.isInteger)||bounds.width<=0||bounds.height<=0)return callback(null);
        approvedBounds=bounds;approvedUntil=Date.now()+30000;approvedDuration=duration;approvedPeer=person;rememberApproved=result.checkboxChecked===true;
      }
      callback({video:selected.source,...(req.audioRequested&&process.platform==='win32'?{audio:'loopback'}:{})});
    }catch{callback(null)}
  });
  // Stop on display changes rather than risking sending clicks to another monitor.
  for(const event of ['display-added','display-removed','display-metrics-changed'])screen.on(event,()=>{if(active||starting||approvedUntil||prepareUntil)stop()});
  const emergency=globalShortcut.register('CommandOrControl+Shift+F12',()=>stop());
  ipcMain.handle('control:start',async e=>{
    if(!local(e)||!emergency||active||starting||applyingUpdate||Date.now()>approvedUntil||!approvedDuration||process.platform!=='win32')return false;
    const nonce=++generation,bounds=approvedBounds,person=approvedPeer,remember=rememberApproved,duration=approvedDuration;starting=true;approvedUntil=0;approvedDuration=0;approvedBounds=null;approvedPeer=null;rememberApproved=false;verifiedPeer=null;
    try{
      if(nonce!==generation||!local(e)||!bounds||!person)return false;
      const exe=app.isPackaged?path.join(process.resourcesPath,'helper','ControlInput.exe'):path.join(__dirname,'publish','ControlInput.exe');
      const child=spawn(exe,[bounds.x,bounds.y,bounds.width,bounds.height].map(String),{stdio:['pipe','pipe','ignore'],windowsHide:true,shell:false});
      helper=child;
      const status=createInterface({input:child.stdout,crlfDelay:Infinity});
      // Do not enable control unless the native physical-key emergency hook
      // has installed successfully. A failed or exited helper fails closed.
      const ready=new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>done(Error('Emergency shortcut unavailable')),5000);
        function done(error){clearTimeout(timeout);status.off('line',onLine);child.off('exit',onExit);child.off('error',done);error?reject(error):resolve();}
        function onLine(line){if(line==='ready')done();}
        function onExit(){done(Error('Input helper stopped before ready'));}
        status.on('line',onLine);child.once('exit',onExit);child.once('error',done);
      });
      status.on('line',line=>{
        if(helper!==child)return;
        if(line==='emergency-stop'){stop();return;}
        if(!active||pausedUntil||!remainingSession(leaseEndsAt)||!win||win.isDestroyed())return;
        if(line==='mouse-lock:1'||line==='mouse-lock:0')win.webContents.send('control:mouse-lock',line==='mouse-lock:1');
      });
      child.once('exit',()=>status.close());
      child.stdin.on('error',()=>{if(helper===child)stop()});
      child.on('error',()=>{if(helper===child)stop()});
      child.on('exit',()=>{if(helper===child)stop()});
      await ready;
      if(helper!==child||nonce!==generation){child.stdin.end();return false;}
      active=true;activePeer=person;rateTime=0;count=0;
      if(remember){try{trust.remember(person.key)}catch{win.webContents.send('control:trust-error');}}
      win.webContents.send('control:trust-changed');
      win.setAlwaysOnTop(true);win.setTitle('CONTROL ACTIVE — Win+S to stop');
      leaseEndsAt=Date.now()+duration;if(Number.isFinite(duration))lease=setTimeout(()=>stop(),duration);return sessionStatus(leaseEndsAt);
    }catch{stop();return false}finally{starting=false}
  });
  ipcMain.on('control:pause',e=>{
    if(!local(e)||!active||!helper||pausedUntil)return;
    if(!remainingSession(leaseEndsAt)){stop();return;}
    pausedUntil=pauseDeadline(leaseEndsAt);verifiedPeer=null;challenges.clear();
    try{helper.stdin.write(JSON.stringify({type:'release'})+'\n')}catch{stop();return;}
    win.setTitle('CONTROL PAUSED — Win+S to stop');
    pauseTimer=setTimeout(()=>stop(),Math.max(0,pausedUntil-Date.now()));
  });
  ipcMain.handle('control:resume',e=>{
    if(!local(e)||!active||!helper||!pausedUntil||Date.now()>=pausedUntil||!verifiedPeer||Date.now()>=verifiedPeer.expires||verifiedPeer.key!==activePeer?.key||verifiedPeer.locator!==activePeer?.locator)return false;
    if(!remainingSession(leaseEndsAt)){stop();return false;}
    clearTimeout(pauseTimer);pausedUntil=0;verifiedPeer=null;
    win.setTitle('CONTROL ACTIVE — Win+S to stop');return sessionStatus(leaseEndsAt);
  });
  ipcMain.on('control:input',(e,event)=>{
    if(!local(e)||!active||!helper||pausedUntil)return;
    if(!remainingSession(leaseEndsAt)){stop();return;}
    const data=validate(event);if(!data)return;
    const now=Date.now();if(now-rateTime>=1000){rateTime=now;count=0;}
    if(++count>180||helper.stdin.writableLength>8192){stop();return;}
    try{helper.stdin.write(JSON.stringify(data)+'\n')}catch{stop()}
  });
  ipcMain.on('control:stop',e=>{if(local(e))stop(false)});
  const checker=createUpdateChecker({fetch:net.fetch.bind(net),dialog,shell,version:app.getVersion(),getWindow:()=>win,downloads:app.getPath('downloads'),isBusy:()=>active||starting||applyingUpdate||Date.now()<=approvedUntil,installedExecutable:app.isPackaged?process.execPath:null,applyUpdate:async(file,{version,digest,signer})=>{
    if(active||starting||applyingUpdate||Date.now()<=approvedUntil)throw Error('End the control session before updating.');
    applyingUpdate=true;
    try{
      if(process.platform!=='win32'||!app.isPackaged)throw Error('Automatic installation is available only for the installed Windows app.');
      const script=path.join(process.resourcesPath,'helper','update-runner.ps1');
      await launchUpdateRunner({spawn,systemRoot:process.env.SystemRoot,script,installer:file,installDirectory:path.dirname(process.execPath),appExecutable:process.execPath,parentProcessId:process.pid,version,digest,signer});
      app.quit();
    }
    catch(e){applyingUpdate=false;throw e;}
  }});
  const startupItem={label:'Launch Control when I sign in',type:'checkbox',checked:startupEnabled,click:async item=>{
    const enable=item.checked;
    try{
      if(enable){
        const consent=await dialog.showMessageBox(win,{type:'question',title:'Launch Control at sign-in?',message:'Allow Control to start when you sign in to Windows?',detail:'This creates a standard shortcut in your Windows Startup folder. Control will not enable remote control without your local approval.',buttons:['Not now','Allow'],defaultId:0,cancelId:0});
        if(consent.response!==1){item.checked=false;return;}
      }
      await setStartupShortcut({shortcut:startupShortcut,target:process.execPath,shell,enabled:enable});
    }catch(error){
      item.checked=!enable;
      await dialog.showMessageBox(win,{type:'error',title:'Startup setting unavailable',message:'Could not update the Windows Startup shortcut.',detail:String(error.message||error)});
    }
  }};
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:'Control',submenu:[{label:'Check for updates',click:()=>checker.check(true)},...(app.isPackaged&&process.platform==='win32'?[startupItem]:[]),{label:'Revoke all remembered devices',click:async()=>{if(active||starting)return;const r=await dialog.showMessageBox(win,{type:'warning',message:'Remove all remembered Windows device authorizations?',detail:'Pairings remain in the app; subsequent sessions still require local approval.',buttons:['Cancel','Revoke all'],defaultId:0,cancelId:0});if(r.response===1&&!active&&!starting){try{trust.clear();stop(false);win.webContents.send('control:trust-changed')}catch{await dialog.showMessageBox(win,{type:'error',message:'Could not clear Windows trust storage.'})}}}},{type:'separator'},{role:'quit'}]},
    {role:'editMenu'},{role:'viewMenu'}
  ]));
  if(app.isPackaged){
    win.webContents.once('did-finish-load',()=>setTimeout(()=>checker.check(false),1500));
    const interval=setInterval(()=>checker.check(false),6*60*60*1000);
    win.once('closed',()=>clearInterval(interval));
  }
  win.loadFile(path.join(__dirname,'..','index.html'));
});
app.on('before-quit',()=>{stop(false);globalShortcut.unregisterAll()});
app.on('window-all-closed',()=>app.quit());

