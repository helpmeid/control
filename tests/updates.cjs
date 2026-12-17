const assert=require('node:assert/strict');
const os=require('node:os');
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {newer,releaseAsset,downloadAsset}=require('../windows/updates.cjs');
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
  await assert.rejects(downloadAsset({...valid,digest:'0'.repeat(64)},async()=>new Response(bytes),dir),/checksum/);
  await assert.rejects(downloadAsset(valid,async()=>new Response(Buffer.concat([bytes,bytes])),dir),/size/);
  assert.equal((await fs.readdir(dir)).length,1);
 }finally{await fs.rm(dir,{recursive:true,force:true})}
 console.log('PASS: releases, no downgrade, trusted URL, checksum and size verification');
})().catch(e=>{console.error(e);process.exitCode=1});
