const assert=require('node:assert/strict');
const os=require('node:os');
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {newer,releaseAsset,downloadAsset,samePublisher,verifyDownloadedFile,createUpdateChecker}=require('../windows/updates.cjs');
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
  const file=await downloadAsset(valid,async()=>new Response(bytes),dir);
  assert.deepEqual(await fs.readFile(file),bytes);
  assert.equal(await verifyDownloadedFile(file,valid),true);
  assert.equal(await verifyDownloadedFile(file,{...valid,digest:'0'.repeat(64)}),false);
  const signer='a'.repeat(64);
  assert.equal(await samePublisher('app','installer',async()=>signer),true);
  assert.equal(await samePublisher('app','installer',async p=>p==='app'?signer:'b'.repeat(64)),false);
  assert.equal(await samePublisher('app','installer',async()=>null),false);
  assert.equal(await samePublisher('app','installer',async p=>p==='app'?signer:null),false);
  await assert.rejects(downloadAsset({...valid,digest:'0'.repeat(64)},async()=>new Response(bytes),dir),/checksum/);
  await assert.rejects(downloadAsset(valid,async()=>new Response(Buffer.concat([bytes,bytes])),dir),/size/);
  assert.equal((await fs.readdir(dir)).length,1);
  for(const [trusted,confirm,expectInstall] of [[false,true,false],[true,false,false],[true,true,true]]){
    let prompts=0,installed=0;
    const checker=createUpdateChecker({
      fetch:async url=>url.includes('api.github.com')?new Response(JSON.stringify(release)):new Response(bytes),
      dialog:{showMessageBox:async()=>({response:++prompts===1?1:confirm?1:0})},
      shell:{showItemInFolder(){}},version:'3.1.0',getWindow:()=>({isDestroyed:()=>false,setProgressBar(){}}),
      downloads:dir,isBusy:()=>false,installedExecutable:'app',getSigner:async()=>trusted?signer:null,
      applyUpdate:async()=>{installed++}
    });
    await checker.check(true);
    assert.equal(installed,expectInstall?1:0);
  }
 }finally{await fs.rm(dir,{recursive:true,force:true})}
 console.log('PASS: releases, no downgrade, trusted URL, checksum and size verification');
})().catch(e=>{console.error(e);process.exitCode=1});
