const assert=require('node:assert/strict');
const {generateKeyPairSync,sign,randomUUID}=require('node:crypto');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createChallengeVerifier,createTrustStore}=require('../windows/trust.cjs');
function device(){
  const keys=generateKeyPairSync('ec',{namedCurve:'P-256'});const j=keys.publicKey.export({format:'jwk'});
  return {...keys,raw:Buffer.concat([Buffer.from([4]),Buffer.from(j.x,'base64url'),Buffer.from(j.y,'base64url')]).toString('base64url')};
}
const a=device(),b=device(),c=device();let now=1000;
const verifier=createChallengeVerifier({clock:()=>now});
const meta={peerKey:a.raw,peerLocator:'12345',hostKey:b.raw,hostLocator:'54321'};
const fp='a=fingerprint:sha-256 '+Array(32).fill('AB').join(':');
function proof(nonce,signer=a,patch={}){
 const data=JSON.stringify(['control-v2','control',[meta.peerLocator,meta.peerKey,randomUUID()],[meta.hostLocator,meta.hostKey,nonce],fp,fp]);
 const signature=sign('sha256',Buffer.from(data),{key:signer.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
 return {transcript:data,signature,...patch};
}
let challenge=verifier.issue(meta),message=proof(challenge);assert.equal(verifier.consume(message).key,a.raw);assert.equal(verifier.consume(message),null);
challenge=verifier.issue(meta);assert.equal(verifier.consume(proof(challenge,c)),null);assert.equal(verifier.consume(proof(challenge)),null);
challenge=verifier.issue(meta);assert.equal(verifier.consume(proof(randomUUID())),null);
challenge=verifier.issue(meta);now+=90001;assert.equal(verifier.consume(proof(challenge)),null);
challenge=verifier.issue(meta);verifier.clear();assert.equal(verifier.consume(proof(challenge)),null);
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'control-trust-test-'));
try{
 const opts={file:path.join(directory,'trust.bin'),protect:s=>Buffer.from(s),unprotect:b=>b.toString(),clock:()=>now};
 let store=createTrustStore(opts);assert.equal(store.has(a.raw),false);store.remember(a.raw);
 store=createTrustStore(opts);assert.equal(store.has(a.raw),true);assert.equal(store.has(c.raw),false);
 store.revoke(a.raw);assert.equal(createTrustStore(opts).has(a.raw),false);
 store.remember(c.raw);store.clear();assert.equal(createTrustStore(opts).has(c.raw),false);
 fs.writeFileSync(opts.file,'corrupt');store=createTrustStore(opts);assert.equal(store.has(c.raw),false);assert.throws(()=>store.remember(c.raw));
}finally{fs.rmSync(directory,{recursive:true,force:true})}
console.log('PASS: native proof verification, one-use challenge, expired and wrong-key rejection, persistent trust and revocation');
