const fs=require('node:fs');
const fsp=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {Readable,Transform}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const API='https://api.github.com/repos/helpmeid/control/releases/latest';
const REPO='https://github.com/helpmeid/control/releases';
const LIMIT=512*1024*1024;
function versionParts(v){
  if(typeof v!=='string'||!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v))return null;
  return v.split('.').map(Number);
}
function newer(candidate,current){
  const a=versionParts(candidate),b=versionParts(current);
  if(!a||!b)return false;
  for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]>b[i];
  return false;
}
function releaseAsset(release,current){
  if(!release||release.draft!==false||release.prerelease!==false||typeof release.tag_name!=='string'||!release.tag_name.startsWith('v'))return null;
  const version=release.tag_name.slice(1);
  if(!newer(version,current))return null;
  const name='Control-Setup-'+version+'.exe';
  const url=REPO+'/download/v'+version+'/'+name;
  const asset=Array.isArray(release.assets)&&release.assets.find(a=>a&&a.name===name&&a.browser_download_url===url&&a.state==='uploaded');
  if(!asset||!Number.isSafeInteger(asset.size)||asset.size<=0||asset.size>LIMIT||typeof asset.digest!=='string'||!/^sha256:[a-f0-9]{64}$/i.test(asset.digest))throw Error('The newer release is missing a valid installer checksum.');
  return {version,name,url,size:asset.size,digest:asset.digest.slice(7).toLowerCase()};
}
async function downloadAsset(asset,fetch,downloads){
  await fsp.mkdir(downloads,{recursive:true});
  const directory=await fsp.mkdtemp(path.join(downloads,'Control-update-'));
  const temporary=path.join(directory,asset.name+'.part');
  const finished=path.join(directory,asset.name);
  let received=0;const hash=createHash('sha256');
  const verify=new Transform({transform(chunk,_enc,cb){
    received+=chunk.length;if(received>asset.size)return cb(Error('Installer exceeds expected size.'));
    hash.update(chunk);cb(null,chunk);
  }});
  const signal=AbortSignal.timeout(10*60*1000);
  try{
    const response=await fetch(asset.url,{signal,redirect:'follow',credentials:'omit'});
    if(!response.ok||!response.body)throw Error('Installer download failed.');
    await pipeline(Readable.fromWeb(response.body),verify,fs.createWriteStream(temporary,{flags:'wx'}),{signal});
    if(received!==asset.size||hash.digest('hex')!==asset.digest)throw Error('Installer checksum or size did not match. The file was deleted.');
    await fsp.rename(temporary,finished);
    return finished;
  }catch(error){await fsp.rm(directory,{recursive:true,force:true});throw error}
}
function createUpdateChecker({fetch,dialog,shell,version,getWindow,downloads,isBusy}){
  let checking=false,lastOffered='';
  return {async check(manual=false){
    const win=getWindow();
    if(checking||!win||win.isDestroyed())return;
    if(isBusy()){
      if(manual)await dialog.showMessageBox(win,{type:'info',message:'End the current control session before checking for updates.'});
      return;
    }
    checking=true;let downloading=false;
    try{
      const response=await fetch(API,{headers:{Accept:'application/vnd.github+json','User-Agent':'Control-Windows/'+version},credentials:'omit',signal:AbortSignal.timeout(15000)});
      if(response.status===404){if(manual&&!win.isDestroyed()&&!isBusy())await dialog.showMessageBox(win,{message:'No published Control updates are available yet.'});return;}
      if(!response.ok)throw Error('GitHub returned HTTP '+response.status+'.');
      const asset=releaseAsset(await response.json(),version);
      if(win.isDestroyed()||isBusy())return;
      if(!asset){
        if(manual)await dialog.showMessageBox(win,{message:'Control '+version+' is up to date.'});
        return;
      }
      if(!manual&&lastOffered===asset.version)return;
      lastOffered=asset.version;
      const choice=await dialog.showMessageBox(win,{type:'info',title:'Control update available',message:'Control '+asset.version+' is available.',detail:'Download the installer and verify its SHA-256 checksum against GitHub. The installer is unsigned; you must review and run it yourself. Do not disable Windows security.',buttons:['Not now','Download update'],defaultId:0,cancelId:0});
      if(choice.response!==1||win.isDestroyed()||isBusy())return;
      downloading=true;win.setProgressBar(2);
      const file=await downloadAsset(asset,fetch,downloads);
      if(win.isDestroyed()||isBusy())return;
      const done=await dialog.showMessageBox(win,{type:'info',title:'Update downloaded',message:'Control '+asset.version+' downloaded and checksum verified.',detail:'Close Control before running the installer. Your existing user data is retained by the installer. This checksum does not replace a trusted publisher signature.',buttons:['Close','Show installer'],defaultId:0,cancelId:0});
      if(done.response===1&&!isBusy())shell.showItemInFolder(file);
    }catch(error){
      if((manual||downloading)&&!win.isDestroyed()&&!isBusy())await dialog.showMessageBox(win,{type:'warning',title:'Update unavailable',message:'Could not complete the update check.',detail:String(error.message||error)});
    }finally{if(downloading&&!win.isDestroyed())win.setProgressBar(-1);checking=false}
  }};
}
module.exports={newer,releaseAsset,downloadAsset,createUpdateChecker};
