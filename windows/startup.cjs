const fs=require('node:fs/promises');
const path=require('node:path');

function startupShortcutPath(appData){
  return path.join(appData,'Microsoft','Windows','Start Menu','Programs','Startup','Control.lnk');
}
async function hasStartupShortcut(shortcut){
  try{return (await fs.stat(shortcut)).isFile()}
  catch(error){if(error.code==='ENOENT')return false;throw error}
}
async function setStartupShortcut({shortcut,target,shell,enabled}){
  if(enabled){
    await fs.mkdir(path.dirname(shortcut),{recursive:true});
    if(!shell.writeShortcutLink(shortcut,'replace',{target,cwd:path.dirname(target),description:'Launch Control when you sign in'}))throw Error('Windows could not create the Startup shortcut.');
  }else{
    try{await fs.unlink(shortcut)}
    catch(error){if(error.code!=='ENOENT')throw error}
  }
}
module.exports={startupShortcutPath,hasStartupShortcut,setStartupShortcut};
