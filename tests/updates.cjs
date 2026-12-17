const assert=require('node:assert/strict');
const os=require('node:os');
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {newer,releaseAsset,downloadAsset,samePublisher,verifyDownloadedFile,createUpdateChecker,launchUpdateRunner}=require('../windows/updates.cjs');
(async()=>{
 const bytes=Buffer.from('test installer bytes');
 const asset={name:'Control-Setup-3.2.0.exe',browser_download_url:'https://github.com/helpmeid/control/releases/download/v3.2.0/Control-Setup-3.2.0.exe',state:'uploaded',size:bytes.length,digest:'sha256:'+createHash('sha256').update(bytes).digest('hex')};
 const release={tag_name:'v3.2.0',draft:false,prerelease:false,assets:[asset]};
 assert.equal(newer('3.10.0','3.9.0'),true);
 assert.equal(newer('3.0.0','3.1.0'),false);
 assert.equal(releaseAsset(release,'3.2.0'),null);
 assert.equal(releaseAsset({...release,prerelease:true},'3.1.0'),null);
 assert.throws(()=>releaseAsset({...release,assets:[{...asset,browser_download_url:'https://example.com/bad.exe'}]},'3.1.0'));
 assert.throws(()=>releaseAsset({...release,assets:[{...asset,digest:''}]},'3.1.0'));
 const valid=releaseAsset(release,'3.1.0');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'control-update-test-'));
 try{
  let downloadCount=0;
  const file=await downloadAsset(valid,async()=>{downloadCount++;return new Response(bytes)},dir);
  assert.equal(await downloadAsset(valid,async()=>{downloadCount++;return new Response(bytes)},dir),file);
  assert.equal(downloadCount,1);
  assert.deepEqual(await fs.readFile(file),bytes);
  assert.equal(await verifyDownloadedFile(file,valid),true);
  assert.equal(await verifyDownloadedFile(file,{...valid,digest:'0'.repeat(64)}),false);
  await fs.writeFile(file,'tampered cache');
  await downloadAsset(valid,async()=>{downloadCount++;return new Response(bytes)},dir);
  assert.equal(downloadCount,2);
  assert.equal(await verifyDownloadedFile(file,valid),true);
  const signer='a'.repeat(64);
  assert.equal(await samePublisher('app','installer',async()=>signer),true);
  assert.equal(await samePublisher('app','installer',async p=>p==='app'?signer:'b'.repeat(64)),false);
  assert.equal(await samePublisher('app','installer',async()=>null),false);
  assert.equal(await samePublisher('app','installer',async p=>p==='app'?signer:null),false);
  await assert.rejects(downloadAsset({...valid,digest:'0'.repeat(64)},async()=>new Response(bytes),dir),/checksum/);
  await fs.rm(file);
  await assert.rejects(downloadAsset(valid,async()=>new Response(Buffer.concat([bytes,bytes])),dir),/size/);
  let launched;
  const fakeSpawn=(...args)=>{
    launched=args;
    const {EventEmitter}=require('node:events');
    const child=new EventEmitter();
    child.unref=()=>{};
    const readyFile=args[1][args[1].indexOf('-ReadyFile')+1];
    fs.writeFile(readyFile,'ready').then(()=>child.emit('spawn'));
    return child;
  };
  await launchUpdateRunner({spawn:fakeSpawn,systemRoot:'C:\\Windows',script:'C:\\app\\update-runner.ps1',installer:file,installDirectory:'C:\\Program Files\\Control',appExecutable:'C:\\Program Files\\Control\\Control.exe',parentProcessId:123,version:'3.2.0',digest:valid.digest,signer:'a'.repeat(64)});
  assert.equal(launched[0],'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.deepEqual(launched[1].slice(0,4),['-NoProfile','-NonInteractive','-File','C:\\app\\update-runner.ps1']);
  assert.ok(launched[1].includes('C:\\Program Files\\Control'));
  assert.ok(launched[1].includes(file));
  assert.ok(launched[1].includes(valid.digest));
  assert.deepEqual(launched[2],{detached:true,stdio:'ignore',windowsHide:true});
  const exitsBeforeReady=(...args)=>{
    const {EventEmitter}=require('node:events');
    const child=new EventEmitter();
    child.unref=()=>{};
    child.kill=()=>{};
    process.nextTick(()=>{child.emit('spawn');setTimeout(()=>child.emit('exit',1),0)});
    return child;
  };
  await assert.rejects(launchUpdateRunner({spawn:exitsBeforeReady,systemRoot:'C:\\Windows',script:'runner',installer:file,installDirectory:'C:\\app',appExecutable:'C:\\app\\Control.exe',parentProcessId:1,version:'3.2.0',digest:valid.digest,signer:'a'.repeat(64)}),/exited before it could start/);
  assert.throws(()=>launchUpdateRunner({spawn:fakeSpawn,systemRoot:'C:\\Windows',script:'runner',installer:file,installDirectory:'C:\\app',appExecutable:'C:\\app\\Control.exe',parentProcessId:1,version:'invalid',digest:valid.digest,signer:'a'.repeat(64)}),/configuration/);
  for(const [trusted,confirm,expectInstall] of [[false,true,false],[true,false,false],[true,true,true]]){
    let prompts=0,installed=0;
    const checker=createUpdateChecker({
      fetch:async url=>url.includes('api.github.com')?new Response(JSON.stringify(release)):new Response(bytes),
      dialog:{showMessageBox:async()=>({response:++prompts===1?1:confirm?1:0})},
      shell:{showItemInFolder(){}},version:'3.1.0',getWindow:()=>({isDestroyed:()=>false,setProgressBar(){}}),
      downloads:dir,isBusy:()=>false,installedExecutable:'app',getSigner:async()=>trusted?signer:null,
      applyUpdate:async(_file,details)=>{installed++;assert.deepEqual(details,{version:'3.2.0',digest:valid.digest,signer})}
    });
    await checker.check(true);
    assert.equal(installed,expectInstall?1:0);
  }
 }finally{await fs.rm(dir,{recursive:true,force:true})}
 console.log('PASS: releases, no downgrade, trusted URL, checksum and size verification');
})().catch(e=>{console.error(e);process.exitCode=1});
