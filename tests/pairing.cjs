// Run: node tests/pairing.cjs
// Exercises the actual page script with Node WebCrypto and mocked DOM,
// signaling transport and capture. This is not a live WebRTC/network test.
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {createChallengeVerifier}=require('../windows/trust.cjs');
const fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const source=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const peers=new Map();
const later=fn=>setImmediate(fn);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(predicate){
  for(let i=0;i<500;i++){if(predicate())return;await sleep(10)}
  throw Error('Timed out');
}
class Events{
  constructor(){this.events={}}
  on(event,fn){(this.events[event]??=[]).push(fn)}
  emit(event,data){for(const fn of this.events[event]||[])fn(data)}
}
class Wire extends Events{
  constructor(peer,metadata){super();this.peer=peer;this.metadata=metadata;this.open=false}
  send(data){if(this.open)later(()=>this.other.open&&this.other.emit('data',structuredClone(data)))}
  close(){if(this.closed)return;this.closed=true;this.open=false;this.emit('close');this.other.closed=true;this.other.open=false;this.other.emit('close')}
}
class Media extends Events{
  constructor(peer,metadata){super();this.peer=peer;this.metadata=metadata}
  answer(){later(()=>this.emit('stream',{mock:true}))}
  close(){if(this.closed)return;this.closed=true;this.emit('close');this.other.closed=true;this.other.emit('close')}
}
class Peer extends Events{
  constructor(id){
    super();this.id=id;
    later(()=>{if(peers.has(id)){this.emit('error',{type:'unavailable-id'});return}peers.set(id,this);this.emit('open')})
  }
  connect(target,options){
    const outbound=new Wire(target,options.metadata),remote=peers.get(target);
    if(!remote){later(()=>this.emit('error',{type:'peer-unavailable'}));return outbound}
    const inbound=new Wire(this.id,options.metadata);outbound.other=inbound;inbound.other=outbound;
    const a={sdp:'a=fingerprint:sha-256 '+Array(32).fill('A1').join(':')},b={sdp:'a=fingerprint:sha-256 '+Array(32).fill('B2').join(':')};
    outbound.peerConnection={localDescription:a,remoteDescription:b};inbound.peerConnection={localDescription:b,remoteDescription:a};
    later(()=>{remote.emit('connection',inbound);inbound.open=outbound.open=true;inbound.emit('open');outbound.emit('open')});
    return outbound;
  }
  call(target,stream,options){
    const outbound=new Media(target,options.metadata),inbound=new Media(this.id,options.metadata);
    outbound.other=inbound;inbound.other=outbound;later(()=>peers.get(target).emit('call',inbound));return outbound;
  }
  destroy(){this.destroyed=true;if(peers.get(this.id)===this)peers.delete(this.id)}
}
class Element{
  constructor(){this.textContent='';this.value='';this.children=[];this.hidden=false;this.classList={toggle(){}}}
  replaceChildren(){this.children=[]}
  append(...nodes){this.children.push(...nodes)}
  setAttribute(){}
  select(){}
  focus(){}
}
// Minimal IndexedDB transaction mock; production browser storage is not exercised.
function mockIndexedDB(saved){
  const db={close(){},createObjectStore(){},transaction(){
    const tx={objectStore(){return {
      get(){const request={};later(()=>{request.result=saved.get('__vault');tx.oncomplete?.()});return request;},
      add(value){later(()=>{if(saved.has('__vault'))return tx.onabort?.();saved.set('__vault',value);tx.oncomplete?.()});}
    }}};
    return tx;
  }};
  return {open(){const request={result:db};later(()=>{request.onupgradeneeded?.();request.onsuccess?.()});return request;}};
}
function device(saved=new Map(),host=false){
  const elements=new Map(),element=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id)};
  const pageEvents={};
  let captureCalls=0,starts=0,stops=0,proofs=0,checked=false;const inputs=[];const verifier=createChallengeVerifier();const controlHost=host?{issueChallenge:async m=>{checked=false;return verifier.issue(m)},verifyProof:async p=>{checked=!!verifier.consume(p);if(checked)proofs++;return checked},prepare:async()=>checked,start:async()=>{if(!checked)return false;starts++;return true},stop:()=>{stops++;checked=false;verifier.clear()},input:d=>inputs.push(d),onStop:()=>{}}:undefined;
  const sandbox={window:{isSecureContext:true,Peer,controlHost},crypto,TextEncoder,TextDecoder,Uint8Array,Uint32Array,btoa,atob,
    document:{getElementById:element,createElement:()=>new Element()},
    indexedDB:mockIndexedDB(saved),localStorage:{getItem:k=>saved.get(k)??null,setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)},
    navigator:{mediaDevices:{getDisplayMedia:async()=>{captureCalls++;const track={stop(){},addEventListener(){}};return {getTracks:()=>[track],getVideoTracks:()=>[track]}}}},
    setTimeout:(fn,ms)=>setTimeout(fn,ms).unref(),clearTimeout,
    setInterval:(fn,ms)=>setInterval(fn,ms).unref(),clearInterval,
    addEventListener:(n,f)=>pageEvents[n]=f,console};
  vm.createContext(sandbox);vm.runInContext(source,sandbox);
  return {element,saved,inputs,proofs:()=>proofs,starts:()=>starts,stops:()=>stops,close:()=>pageEvents.pagehide(),capture:()=>captureCalls,contacts:()=>JSON.parse(saved.get('control-v2')||'{}').contacts||[]};
}
const click=(d,id)=>d.element(id).onclick();
const pair=(a,name,code)=>{a.element('contact-name').value=name;a.element('contact-code').value=code;a.element('add-contact').onsubmit({preventDefault(){}})};
const view=d=>d.element('contacts').children[0].children[1].onclick();
(async()=>{
  let a=device(),b=device();
  await until(()=>a.element('signal').textContent==='Ready'&&b.element('signal').textContent==='Ready');
  const ac=a.element('my-code').value,bc=b.element('my-code').value;
  assert.equal(JSON.parse(a.saved.get('control-v2')).identity.privateJwk,undefined);
  assert.equal(a.saved.get('__vault').privateKey.extractable,false);
  await assert.rejects(crypto.subtle.exportKey('jwk',a.saved.get('__vault').privateKey));
  assert.match(ac,/^\d{5}$/);assert.match(bc,/^\d{5}$/);assert.notEqual(ac,bc);
  pair(a,'My PC',bc);await until(()=>a.element('session').hidden);assert.equal(b.contacts().length,0);
  click(b,'pair-toggle');pair(a,'My PC',bc);
  await until(()=>a.element('accept').textContent==='Fingerprint matches'&&b.element('accept').textContent==='Fingerprint matches');
  assert.equal(a.element('remote-fingerprint').textContent,b.element('my-fingerprint').textContent);
  assert.equal(b.element('remote-fingerprint').textContent,a.element('my-fingerprint').textContent);
  click(a,'accept');await sleep(30);assert.equal(a.contacts().length,0);
  click(b,'accept');await until(()=>a.contacts().length===1&&b.contacts().length===1);
  click(a,'end');await until(()=>b.element('session').hidden);
  view(a);await until(()=>!b.element('session').hidden&&b.element('accept').textContent==='Share screen'&&!b.element('accept').hidden);
  assert.equal(b.capture(),0);click(b,'end');await until(()=>a.element('session').hidden);assert.equal(b.capture(),0);
  view(a);await until(()=>!b.element('session').hidden&&b.element('accept').textContent==='Share screen'&&!b.element('accept').hidden);
  await click(b,'accept');await until(()=>!a.element('screen').hidden&&a.element('screen').srcObject?.mock);
  assert.equal(b.capture(),1);click(b,'end');await until(()=>a.element('session').hidden);
  const saved=b.saved;b.close();b=device(saved);
  await until(()=>b.element('signal').textContent==='Ready');
  assert.equal(b.element('my-code').value,bc);assert.equal(b.contacts().length,1);
  b.element('contacts').children[0].children[2].onclick();
  assert.equal(b.contacts().length,0);
  view(a);await until(()=>a.element('session').hidden);assert.equal(b.capture(),0);
  // A different device attempting to reuse a pinned locator cannot obtain approval.
  b.close();const impostor=device();
  await until(()=>impostor.element('signal').textContent==='Ready');
  const impStorage=impostor.saved;impostor.close();
  const impState=JSON.parse(impStorage.get('control-v2'));impState.identity.locator=bc;
  const aState=JSON.parse(a.saved.get('control-v2'));
  impState.contacts=[{name:'Viewer',locator:ac,key:aState.identity.key}];
  impStorage.set('control-v2',JSON.stringify(impState));
  b=device(impStorage);await until(()=>b.element('signal').textContent==='Ready');
  view(a);await until(()=>a.element('session').hidden);
  assert.match(a.element('message').textContent,/verify/);assert.equal(b.capture(),0);
  a.close();b.close();
  a=device();b=device(new Map(),true);
  await until(()=>a.element('signal').textContent==='Ready'&&b.element('signal').textContent==='Ready');
  click(b,'pair-toggle');pair(a,'Windows PC',b.element('my-code').value);
  await until(()=>a.element('accept').textContent==='Fingerprint matches'&&b.element('accept').textContent==='Fingerprint matches');
  click(a,'accept');click(b,'accept');await until(()=>a.contacts().length===1&&b.contacts().length===1);
  click(a,'end');await until(()=>b.element('session').hidden);
  const control=()=>a.element('contacts').children[0].children[3].onclick();
  control();await until(()=>b.element('accept').textContent==='Approve control'&&!b.element('accept').hidden);
  assert.equal(b.starts(),0);assert.equal(b.proofs(),1);click(b,'end');await until(()=>a.element('session').hidden);
  assert.equal(b.starts(),0);
  control();await until(()=>b.element('accept').textContent==='Approve control'&&!b.element('accept').hidden);
  await click(b,'accept');await until(()=>!a.element('control-tools').hidden);
  assert.equal(b.starts(),1);assert.equal(b.proofs(),2);
  a.element('screen').onkeydown({code:'KeyA',preventDefault(){}});
  await until(()=>b.inputs.length===1);assert.equal(b.inputs[0].code,'KeyA');
  const ke=code=>({code,preventDefault(){}});
  a.element('screen').onkeydown(ke('KeyF'));a.element('screen').onkeydown(ke('Digit1'));a.element('screen').onkeyup(ke('Digit1'));a.element('screen').onkeyup(ke('KeyF'));
  await until(()=>b.inputs.length===3);assert.equal(b.inputs[1].code,'F1');assert.equal(b.inputs[1].down,true);assert.equal(b.inputs[2].down,false);
  a.element('screen').onkeydown(ke('KeyF'));a.element('screen').onkeyup(ke('KeyF'));
  await until(()=>b.inputs.length===5);assert.equal(b.inputs[3].code,'KeyF');
  await until(()=>a.element('latency').textContent.includes(' ms'));
  click(b,'end');await until(()=>a.element('session').hidden);assert.ok(b.stops()>0);
  a.close();b.close();
  const old=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
  const oldRaw=Buffer.from(await crypto.subtle.exportKey('raw',old.publicKey)).toString('base64url');
  const jwk=await crypto.subtle.exportKey('jwk',old.privateKey);
  const legacy=new Map([['control-v2',JSON.stringify({identity:{key:oldRaw,locator:'12345',privateJwk:jwk},contacts:[]})],['control-v1',JSON.stringify({identity:{code:oldRaw,privateJwk:jwk}})]]);
  a=device(legacy);await until(()=>a.element('signal').textContent==='Ready');
  assert.equal(a.element('my-code').value,'12345');
  assert.equal(JSON.parse(legacy.get('control-v2')).identity.privateJwk,undefined);
  assert.equal(legacy.has('control-v1'),false);
  assert.equal(legacy.get('__vault').key,oldRaw);
  assert.equal(legacy.get('__vault').privateKey.extractable,false);
  a.close();
  a=device(new Map([['__vault',{key:oldRaw,privateKey:old.privateKey}]]));
  await until(()=>a.element('signal').textContent==='Unavailable');
  assert.match(a.element('message').textContent,/Invalid secure device identity/);a.close();
  console.log('PASS: non-extractable stored identity and legacy migration, no private JWK in localStorage (mock storage)');
  console.log('PASS: verified control request, explicit approval, viewer focus and host stop');
  console.log('PASS: five-digit locator, default closed pairing, both fingerprint confirmations, saved identity, explicit capture consent, decline, revocation, pinned-key mismatch.');
})().catch(e=>{console.error(e);process.exitCode=1});
