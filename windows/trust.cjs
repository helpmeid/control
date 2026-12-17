const {randomUUID,createHash,createPublicKey,verify}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const CODE=/^\d{5}$/;
const KEY=/^[A-Za-z0-9_-]{87}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FP=/^a=fingerprint:sha-256 (?:[0-9a-f]{2}:){31}[0-9a-f]{2}$/i;
function validKey(key){
  if(typeof key!=='string'||!KEY.test(key))return false;
  const raw=Buffer.from(key,'base64url');if(raw.length!==65||raw[0]!==4||raw.toString('base64url')!==key)return false;
  try{publicKey(key);return true}catch{return false}
}
function publicKey(key){
  const b=Buffer.from(key,'base64url');
  return createPublicKey({key:{kty:'EC',crv:'P-256',x:b.subarray(1,33).toString('base64url'),y:b.subarray(33,65).toString('base64url')},format:'jwk'});
}
function validFp(value){return typeof value==='string'&&value.length<=1024&&value.split('|').every(s=>FP.test(s));}
function fingerprint(key){return createHash('sha256').update(Buffer.from(key,'base64url')).digest('hex').toUpperCase().match(/.{4}/g).join(' ');}
function createChallengeVerifier({clock=Date.now}={}){
  let pending=null;
  return {
    issue({peerKey,peerLocator,hostKey,hostLocator}={}){
      pending=null;
      if(!validKey(peerKey)||!validKey(hostKey)||peerKey===hostKey||!CODE.test(peerLocator||'')||!CODE.test(hostLocator||'')||peerLocator===hostLocator)return null;
      const nonce=randomUUID();pending={peerKey,peerLocator,hostKey,hostLocator,nonce,expires:clock()+90000};return nonce;
    },
    consume(message={}){
      const p=pending;pending=null; // always consume; failed proofs cannot be retried
      if(!p||p.expires<=clock()||typeof message.transcript!=='string'||message.transcript.length>4096||typeof message.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(message.signature))return null;
      try{
        const data=JSON.parse(message.transcript);
        if(!Array.isArray(data)||data.length!==6||data[0]!=='control-v2'||data[1]!=='control')return null;
        const [,,remote,own,remoteFp,hostFp]=data;
        if(!Array.isArray(remote)||remote.length!==3||remote[0]!==p.peerLocator||remote[1]!==p.peerKey||!UUID.test(remote[2])||!Array.isArray(own)||own.length!==3||own[0]!==p.hostLocator||own[1]!==p.hostKey||own[2]!==p.nonce||!validFp(remoteFp)||!validFp(hostFp))return null;
        const sig=Buffer.from(message.signature,'base64url');
        if(sig.length!==64||sig.toString('base64url')!==message.signature||!verify('sha256',Buffer.from(message.transcript),{key:publicKey(p.peerKey),dsaEncoding:'ieee-p1363'},sig))return null;
        return {key:p.peerKey,locator:p.peerLocator,fingerprint:fingerprint(p.peerKey),expires:clock()+90000};
      }catch{return null}
    },
    clear(){pending=null}
  };
}
function createTrustStore({file,protect,unprotect,clock=Date.now}){
  let records=new Map(),usable=true;
  try{
    if(fs.existsSync(file)){
      const encrypted=fs.readFileSync(file);if(encrypted.length>1024*1024)throw Error('Invalid trust file');
      const data=JSON.parse(unprotect(encrypted));
      if(!Array.isArray(data)||data.length>100||data.some(r=>!r||!validKey(r.key)||!Number.isSafeInteger(r.approvedAt)))throw Error('Invalid trust records');
      records=new Map(data.map(r=>[r.key,{key:r.key,approvedAt:r.approvedAt}]));
    }
  }catch{usable=false;records.clear()}
  function persist(next){
    if(!usable)throw Error('Trusted device storage unavailable');
    const temp=file+'.'+randomUUID()+'.tmp';
    try{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(temp,protect(JSON.stringify([...next.values()])),{flag:'wx',mode:0o600});fs.renameSync(temp,file);records=next;}
    finally{try{fs.unlinkSync(temp)}catch{}}
  }
  return {
    list:()=>[...records.values()],
    has:key=>records.has(key),
    remember(key){
      if(!validKey(key)||(!records.has(key)&&records.size>=100))throw Error('Invalid trusted device');
      const next=new Map(records);next.set(key,{key,approvedAt:clock()});persist(next);
    },
    revoke(key){if(!records.has(key))return;const next=new Map(records);next.delete(key);persist(next);},
    clear(){if(!usable){fs.rmSync(file,{force:true});usable=true;records.clear();return;}persist(new Map())}
  };
}
module.exports={createChallengeVerifier,createTrustStore,fingerprint};
