const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {startupShortcutPath,hasStartupShortcut,setStartupShortcut}=require('../windows/startup.cjs');
(async()=>{
 const appData=await fs.mkdtemp(path.join(os.tmpdir(),'control-startup-test-'));
 try{
  const shortcut=startupShortcutPath(appData),target=path.join(appData,'Programs','Control.exe');
  assert.equal(await hasStartupShortcut(shortcut),false);
  let written;
  const shell={writeShortcutLink:(...args)=>{written=args;return true}};
  await setStartupShortcut({shortcut,target,shell,enabled:true});
  assert.deepEqual(written,[shortcut,'replace',{target,cwd:path.dirname(target),description:'Launch Control when you sign in'}]);
  await fs.writeFile(shortcut,'shortcut');
  assert.equal(await hasStartupShortcut(shortcut),true);
  await setStartupShortcut({shortcut,target,shell,enabled:false});
  assert.equal(await hasStartupShortcut(shortcut),false);
  await assert.rejects(setStartupShortcut({shortcut,target,shell:{writeShortcutLink:()=>false},enabled:true}),/could not create/i);
 }finally{await fs.rm(appData,{recursive:true,force:true})}
 console.log('PASS: opt-in Startup shortcut creation and removal');
})().catch(error=>{console.error(error);process.exitCode=1});
