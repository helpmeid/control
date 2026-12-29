// Run: node tests/pairing.cjs
// Exercises the actual page script with Node WebCrypto and mocked DOM,
// signaling transport and capture. This is not a live WebRTC/network test.
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {createChallengeVerifier}=require('../windows/trust.cjs');
const {sessionDuration,remainingSession,sessionStatus,pauseDeadline}=require('../windows/session.cjs');
const fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const source=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const peers=new Map();
const later=fn=>setImmediate(fn);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let clockOffset=0;
const mockNow=()=>Date.now()+clockOffset;
class TestDate extends Date{static now(){return mockNow()}}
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
  constructor(peer,metadata){super();this.peer=peer;this.metadata=metadata;this.open=false;this.dataChannel={bufferedAmount:0}}
  send(data){if(this.open)later(()=>this.other.open&&this.other.emit('data',structuredClone(data)))}
  close(){if(this.closed)return;this.closed=true;this.open=false;this.emit('close');this.other.closed=true;this.other.open=false;this.other.emit('close')}
}
class Media extends Events{
  constructor(peer,metadata){super();this.peer=peer;this.metadata=metadata}
  answer(stream,options){assert.equal(typeof options?.sdpTransform,'function');later(()=>this.emit('stream',this.stream))}
  close(){if(this.closed)return;this.closed=true;this.emit('close');this.other.closed=true;this.other.emit('close')}
}
class Peer extends Events{
  constructor(id){
    super();this.id=id;
    later(()=>{if(peers.has(id)){this.emit('error',{type:'unavailable-id'});return}peers.set(id,this);this.emit('open')})
  }
  connect(target,options){
    const outbound=new Wire(target,options.metadata),remote=peers.get(target);this.lastWire=outbound;
    if(!remote){later(()=>this.emit('error',{type:'peer-unavailable'}));return outbound}
    const inbound=new Wire(this.id,options.metadata);outbound.other=inbound;inbound.other=outbound;
    const a={sdp:'a=fingerprint:sha-256 '+Array(32).fill('A1').join(':')},b={sdp:'a=fingerprint:sha-256 '+Array(32).fill('B2').join(':')};
    outbound.peerConnection={localDescription:a,remoteDescription:b};inbound.peerConnection={localDescription:b,remoteDescription:a};
    later(()=>{remote.emit('connection',inbound);inbound.open=outbound.open=true;inbound.emit('open');outbound.emit('open')});
    return outbound;
  }
  call(target,stream,options){
    assert.equal(typeof options.sdpTransform,'function');
    const outbound=new Media(target,options.metadata),inbound=new Media(this.id,options.metadata);
    outbound.other=inbound;inbound.other=outbound;inbound.stream=stream;later(()=>peers.get(target).emit('call',inbound));return outbound;
  }
  reconnect(){this.reconnectCalls=(this.reconnectCalls||0)+1;this.disconnected=false;this.emit('open')}
  destroy(){this.destroyed=true;if(peers.get(this.id)===this)peers.delete(this.id)}
}
class Element{
  constructor(){this.textContent='';this.value='';this.children=[];this.hidden=false;this.classes=new Set();this.classList={toggle:(n,v)=>v?this.classes.add(n):this.classes.delete(n),add:n=>this.classes.add(n)}}
  replaceChildren(){this.children=[]}
  append(...nodes){this.children.push(...nodes)}
  setAttribute(){}
  select(){}
  focus(){}
}
function device(saved=new Map(),host=false,sessionSaved=new Map(),popout=false){
  const elements=new Map(),element=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id)};
  const pageEvents={},documentEvents={},animationFrames=new Map(),videoFrames=new Map();
  let nextFrame=0,draws=0;
  const video=element('screen'),canvas=element('desktop'),audio=element('remote-audio');
  element('share-audio').checked=true;element('session-limit').value='30';let audioPlays=0,blockAudio=false,popupURL=null;audio.play=async()=>{if(blockAudio)throw Error('Autoplay blocked');audioPlays++};
  video.readyState=2;video.videoWidth=1920;video.videoHeight=1080;video.currentTime=0;
  video.play=async()=>{};
  canvas.getContext=()=>({drawImage:(source,x,y,w,h)=>{assert.equal(source,video);assert.equal(w,video.videoWidth);assert.equal(h,video.videoHeight);draws++;}});
  canvas.getBoundingClientRect=()=>({left:0,top:0,width:960,height:540});
  function tickFrame(){const frames=[...animationFrames.values()];animationFrames.clear();frames.forEach(fn=>fn(performance.now()));}
  function enableVideoCallbacks(){
    video.requestVideoFrameCallback=fn=>{videoFrames.set(++nextFrame,fn);return nextFrame;};
    video.cancelVideoFrameCallback=id=>videoFrames.delete(id);
  }
  function tickVideoFrame(){const frames=[...videoFrames.values()];videoFrames.clear();frames.forEach(fn=>fn(performance.now(),{}));}
  const doc={body:new Element(),getElementById:element,createElement:()=>new Element(),fullscreenElement:null,addEventListener:(name,fn)=>documentEvents[name]=fn,exitFullscreen:async()=>{doc.fullscreenElement=null;documentEvents.fullscreenchange?.()}};
  doc.pointerLockElement=null;doc.exitPointerLock=()=>{doc.pointerLockElement=null;documentEvents.pointerlockchange?.()};
  element('input-surface').requestPointerLock=async()=>{doc.pointerLockElement=element('input-surface');documentEvents.pointerlockchange?.()};
  element('player').requestFullscreen=async()=>{doc.fullscreenElement=element('player');documentEvents.fullscreenchange?.()};
  let mouseLockListener,stopListener;let selectedMinutes=0,leaseEnd=0,pausedUntil=0,lastCapture,lastConstraints,captureCalls=0,starts=0,stops=0,proofs=0,pauses=0,resumes=0,checked=false;const inputs=[];const verifier=createChallengeVerifier();const controlHost=host?{issueChallenge:async m=>{checked=false;return verifier.issue(m)},verifyProof:async p=>{checked=!!verifier.consume(p);if(checked)proofs++;return checked},prepare:async minutes=>{if(!checked||!sessionDuration(minutes))return false;selectedMinutes=minutes;return true},start:async()=>{if(!checked||!selectedMinutes)return false;starts++;leaseEnd=mockNow()+sessionDuration(selectedMinutes);return sessionStatus(leaseEnd,mockNow())},pause:()=>{pauses++;checked=false;pausedUntil=pauseDeadline(leaseEnd,mockNow());},resume:async()=>{if(!checked||!leaseEnd||mockNow()>=pausedUntil||!remainingSession(leaseEnd,mockNow()))return false;pausedUntil=0;resumes++;return sessionStatus(leaseEnd,mockNow());},stop:()=>{stops++;checked=false;leaseEnd=pausedUntil=0;verifier.clear()},input:d=>inputs.push(d),onMouseLock:cb=>{mouseLockListener=cb},onStop:cb=>{stopListener=cb}}:undefined;
  const sandbox={window:{isSecureContext:true,Peer,controlHost,open:url=>{popupURL=url;return {}},close:()=>pageEvents.pagehide()},location:{hash:popout?'#viewer':'',href:'https://control.example/'+(popout?'#viewer':''),reload(){}},crypto,TextEncoder,TextDecoder,Uint8Array,Uint32Array,btoa,atob,Date:TestDate,
    document:doc,performance,requestAnimationFrame:fn=>{animationFrames.set(++nextFrame,fn);return nextFrame;},cancelAnimationFrame:id=>animationFrames.delete(id),
    sessionStorage:{getItem:k=>sessionSaved.get(k)??null,setItem:(k,v)=>sessionSaved.set(k,v),removeItem:k=>sessionSaved.delete(k)},
    localStorage:{getItem:k=>saved.get(k)??null,setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)},
    navigator:{mediaDevices:{getDisplayMedia:async constraints=>{captureCalls++;lastConstraints=constraints;const track={enabled:true,stop(){},addEventListener(){}},sound={enabled:true,stop(){},addEventListener(){}};const audioTracks=constraints.audio?[sound]:[];return lastCapture={mock:true,getTracks:()=>[track,...audioTracks],getVideoTracks:()=>[track],getAudioTracks:()=>audioTracks}}}},
    setTimeout:(fn,ms)=>setTimeout(fn,ms).unref(),clearTimeout,
    setInterval:(fn,ms)=>setInterval(fn,ms).unref(),clearInterval,
    addEventListener:(n,f)=>pageEvents[n]=f,console};
  vm.createContext(sandbox);vm.runInContext(source,sandbox);
  return {element,doc,saved,sessionSaved,mouseLock:value=>mouseLockListener?.(value),emergencyStop:()=>{controlHost.stop();stopListener?.()},network:online=>{sandbox.navigator.onLine=online;pageEvents[online?'online':'offline']?.()},selectedMinutes:()=>selectedMinutes,leaseEnd:()=>leaseEnd,lastCapture:()=>lastCapture,lastConstraints:()=>lastConstraints,audioPlays:()=>audioPlays,blockAudio:v=>blockAudio=v,popupURL:()=>popupURL,pauses:()=>pauses,resumes:()=>resumes,inputs,pageEvents,signalPeer:()=>peers.get('control-v2-'+element('my-code').value),wire:()=>peers.get('control-v2-'+element('my-code').value)?.lastWire,tickFrame,tickVideoFrame,enableVideoCallbacks,draws:()=>draws,pendingFrames:()=>animationFrames.size,pendingVideoFrames:()=>videoFrames.size,proofs:()=>proofs,starts:()=>starts,stops:()=>stops,close:()=>pageEvents.pagehide(),capture:()=>captureCalls,contacts:()=>JSON.parse(saved.get('control-v2')||'{}').contacts||[]};
}
const click=(d,id)=>d.element(id).onclick();
const pair=(a,name,code)=>{a.element('contact-name').value=name;a.element('contact-code').value=code;a.element('add-contact').onsubmit({preventDefault(){}})};
const view=d=>d.element('contacts').children[0].children[1].onclick();
(async()=>{
  let a=device(),b=device();
  await until(()=>a.element('signal').textContent==='Ready'&&b.element('signal').textContent==='Ready');
  const ac=a.element('my-code').value,bc=b.element('my-code').value;
  assert.match(ac,/^\d{5}$/);assert.match(bc,/^\d{5}$/);assert.notEqual(ac,bc);
  pair(a,'My PC',bc);await until(()=>a.element('session').hidden);assert.equal(b.contacts().length,0);
  click(b,'pair-toggle');pair(a,'My PC',bc);
  await until(()=>a.element('accept').textContent==='Fingerprint matches'&&b.element('accept').textContent==='Fingerprint matches');
  assert.equal(a.element('remote-fingerprint').textContent,b.element('my-fingerprint').textContent);
  assert.equal(b.element('remote-fingerprint').textContent,a.element('my-fingerprint').textContent);
  click(a,'accept');await sleep(30);assert.equal(a.contacts().length,0);
  click(b,'accept');await until(()=>a.contacts().length===1&&b.contacts().length===1);
  click(a,'end');await until(()=>b.element('session').hidden);
  a.element('contacts').children[0].children[3].onclick();await until(()=>a.element('session').hidden);assert.match(a.element('message').textContent,/installed Windows Control app/);
  view(a);await until(()=>!b.element('session').hidden&&b.element('accept').textContent==='Share screen'&&!b.element('accept').hidden);
  assert.equal(b.capture(),0);click(b,'end');await until(()=>a.element('session').hidden);assert.equal(b.capture(),0);
  view(a);await until(()=>!b.element('session').hidden&&b.element('accept').textContent==='Share screen'&&!b.element('accept').hidden);
  b.element('share-audio').checked=false;await click(b,'accept');await until(()=>!a.element('screen').hidden&&a.element('screen').srcObject?.mock);assert.equal(b.lastConstraints().audio,false);assert.equal(a.element('sound').hidden,true);
  assert.equal(b.capture(),1);click(b,'end');await until(()=>a.element('session').hidden);
  const saved=b.saved;b.close();b=device(saved);
  await until(()=>b.element('signal').textContent==='Ready');
  assert.equal(b.element('my-code').value,bc);assert.equal(b.contacts().length,1);
  b.element('contacts').children[0].children[2].onclick();
  assert.equal(b.contacts().length,0);
  view(a);await until(()=>a.element('session').hidden);assert.equal(b.capture(),0);assert.match(a.element('message').textContent,/not paired/);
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
  const pairedStore=a.saved,oldState=JSON.parse(pairedStore.get('control-v2')),oldLocator=oldState.identity.locator;
  const duplicate=device(new Map(pairedStore));await until(()=>duplicate.element('signal').textContent==='Device already open');assert.equal(duplicate.element('my-code').value,oldLocator);duplicate.close();
  a.close();const used=new Set([oldLocator,b.element('my-code').value]);let newLocator='12345';while(used.has(newLocator))newLocator=String(Number(newLocator)+1);oldState.identity.locator=newLocator;pairedStore.set('control-v2',JSON.stringify(oldState));
  // Clone only a claimed public key into an unrelated device, with its own
  // private key. It must not obtain an approval prompt or modify a saved locator.
  let attacker=device();await until(()=>attacker.element('signal').textContent==='Ready');const attackStore=attacker.saved;attacker.close();
  const attack=JSON.parse(attackStore.get('control-v2'));attack.identity.key=oldState.identity.key;attack.identity.locator=newLocator;attack.contacts=oldState.contacts;attackStore.set('control-v2',JSON.stringify(attack));
  attacker=device(attackStore);await until(()=>attacker.element('signal').textContent==='Ready');attacker.element('contacts').children[0].children[3].onclick();await until(()=>attacker.element('session').hidden);assert.match(attacker.element('message').textContent,/verify/);assert.equal(b.contacts()[0].locator,oldLocator);assert.equal(b.capture(),0);attacker.close();
  a=device(pairedStore);await until(()=>a.element('signal').textContent==='Ready');
  const control=()=>a.element('contacts').children[0].children[3].onclick();
  control();await until(()=>b.element('accept').textContent==='Approve control'&&!b.element('accept').hidden);assert.equal(b.contacts()[0].locator,newLocator);
  assert.equal(b.starts(),0);assert.equal(b.proofs(),1);assert.equal(b.element('lease-limit-option').hidden,false);assert.equal(a.element('lease-limit-option').hidden,true);click(b,'end');await until(()=>a.element('session').hidden);
  assert.equal(b.starts(),0);
  a.enableVideoCallbacks();
  control();await until(()=>b.element('accept').textContent==='Approve control'&&!b.element('accept').hidden);
  b.element('session-limit').value='600';await click(b,'accept');await until(()=>!a.element('control-tools').hidden);
  assert.equal(b.starts(),1);assert.equal(b.proofs(),2);assert.equal(b.selectedMinutes(),600);const originalLease=b.leaseEnd();assert.ok(originalLease-Date.now()>9.99*3600000);
  await until(()=>!a.element('lease-panel').hidden);assert.equal(b.element('lease-panel').hidden,false);assert.match(a.element('lease-remaining').textContent,/^(10:00:00|09:59:5[89])$/);assert.match(a.element('tool-handle').textContent,/Control.*\d\d:\d\d:\d\d/);
  const displayBefore=a.element('lease-remaining').textContent;await until(()=>a.element('lease-remaining').textContent!==displayBefore);
  assert.ok(b.lastConstraints().audio);assert.equal(b.lastConstraints().systemAudio,'include');
  await until(()=>a.audioPlays()>0);assert.equal(a.element('remote-audio').srcObject,b.lastCapture());assert.equal(a.element('sound').textContent,'Mute sound');
  click(a,'sound');assert.equal(a.element('remote-audio').muted,true);click(a,'sound');assert.equal(a.element('remote-audio').muted,false);
  a.element('input-surface').onkeydown({code:'KeyA',preventDefault(){}});
  await until(()=>b.inputs.length===1);assert.equal(b.inputs[0].code,'KeyA');
  const ke=code=>({code,preventDefault(){}});
  a.element('input-surface').onkeydown(ke('KeyF'));a.element('input-surface').onkeydown(ke('Digit1'));a.element('input-surface').onkeyup(ke('Digit1'));a.element('input-surface').onkeyup(ke('KeyF'));
  await until(()=>b.inputs.length===3);assert.equal(b.inputs[1].code,'F1');assert.equal(b.inputs[1].down,true);assert.equal(b.inputs[2].down,false);
  a.element('input-surface').onkeydown(ke('KeyF'));a.element('input-surface').onkeyup(ke('KeyF'));
  await until(()=>b.inputs.length===5);assert.equal(b.inputs[3].code,'KeyF');
  click(a,'remote-escape');click(a,'remote-windows');
  await until(()=>b.inputs.length===9);
  assert.deepEqual(b.inputs.slice(5,9).map(e=>[e.code,e.down]),[['Escape',true],['Escape',false],['MetaLeft',true],['MetaLeft',false]]);
  click(a,'f-shortcuts');
  await until(()=>b.inputs.length===10);
  const surface=a.element('input-surface');
  surface.onkeydown(ke('KeyF'));
  await until(()=>b.inputs.length===11);assert.equal(b.inputs[10].code,'KeyF');assert.equal(b.inputs[10].down,true);
  surface.onkeyup(ke('KeyF'));
  await until(()=>b.inputs.length===12);
  surface.onkeydown(ke('Escape'));await until(()=>b.inputs.length===13);assert.equal(b.inputs[12].type,'release');
  click(a,'remote-escape');await until(()=>b.inputs.length===15);
  const video=a.element('screen');
  const canvas=a.element('desktop');
  const beforeDraw=a.draws();a.tickVideoFrame();assert.equal(a.draws(),beforeDraw+1);assert.equal(canvas.width,1920);assert.equal(canvas.height,1080);assert.equal(a.element('stream-resolution').textContent,'Video: 1920×1080');
  a.tickFrame();assert.equal(a.draws(),beforeDraw+1);
  video.currentTime+=1/60;a.tickVideoFrame();assert.equal(a.draws(),beforeDraw+2);
  assert.equal(a.pendingFrames(),1);assert.equal(a.pendingVideoFrames(),1);
  const pointer=(buttons)=>({buttons,button:0,clientX:480,clientY:270,preventDefault(){}});
  surface.onpointerdown(pointer(1));surface.onpointerup(pointer(0));
  await until(()=>b.inputs.length===17);
  assert.deepEqual(b.inputs.slice(15,17).map(e=>[e.type,e.button,e.down,e.x,e.y]),[['button',0,true,.5,.5],['button',0,false,.5,.5]]);
  assert.equal(video.onpointerdown,undefined);
  assert.equal(video.controls,undefined);assert.ok(html.includes('<canvas id="desktop"'));assert.ok(!html.match(/<video[^>]*\scontrols[\s=>]/));
  await click(a,'fullscreen');
  assert.equal(a.doc.fullscreenElement,a.element('player'));
  assert.equal(a.element('fullscreen').textContent,'Exit fullscreen');
  assert.ok(!a.element('player').classes.has('tools-open'));click(a,'tool-handle');assert.ok(a.element('player').classes.has('tools-open'));click(a,'tool-handle');assert.ok(!a.element('player').classes.has('tools-open'));
  surface.onpointerdown(pointer(1));surface.onpointerup(pointer(0));
  await until(()=>b.inputs.length===19);
  await click(a,'fullscreen');assert.equal(a.doc.fullscreenElement,null);
  await until(()=>b.inputs.length===20);assert.equal(b.inputs[19].type,'release');
  await until(()=>a.element('latency').textContent.includes(' ms'));
  click(a,'control-focus');
  const move=(x)=>({buttons:0,clientX:x,clientY:270});
  surface.onpointermove(move(100));surface.onpointermove(move(200));surface.onpointermove(move(300));
  await until(()=>b.inputs.at(-1)?.x===.3125);
  assert.equal(b.inputs[20].x,.10417);
  assert.ok(b.inputs.slice(20).every(e=>e.type==='move'));
  // With a congested channel, only the newest fresh movement should be sent.
  const channel=a.wire().dataChannel;channel.bufferedAmount=2048;
  let count=b.inputs.length;
  surface.onpointermove(move(400));surface.onpointermove(move(480));
  await sleep(15);assert.equal(b.inputs.length,count);
  channel.bufferedAmount=0;
  await until(()=>b.inputs.length===count+1);assert.equal(b.inputs.at(-1).x,.5);
  channel.bufferedAmount=2048;count=b.inputs.length;
  surface.onpointermove(move(700));await sleep(65);channel.bufferedAmount=0;
  await sleep(20);assert.equal(b.inputs.length,count);
  surface.onpointermove(move(500));surface.onblur();
  await until(()=>b.inputs.length>count);
  await sleep(65);assert.equal(b.inputs.at(-1).type,'release');
  // Simulate the viewer losing connectivity during Chromebook sleep.
  const w=a.wire();w.peerConnection.iceConnectionState='disconnected';w.emit('iceStateChanged');
  assert.match(a.element('session-message').textContent,/Waiting for the network/);
  assert.equal(a.element('session').hidden,false);assert.equal(b.starts(),1);
  const pausedCount=b.inputs.length;click(a,'remote-escape');await sleep(30);assert.equal(b.inputs.length,pausedCount);
  const signaling=a.signalPeer();signaling.disconnected=true;signaling.emit('disconnected');
  a.pageEvents.online();await until(()=>a.element('signal').textContent==='Ready');assert.equal(signaling.reconnectCalls,1);
  w.peerConnection.iceConnectionState='connected';w.emit('iceStateChanged');
  assert.match(a.element('session-message').textContent,/Viewing/);assert.equal(b.starts(),1);assert.equal(b.proofs(),2);
  click(a,'remote-escape');await until(()=>b.inputs.length===pausedCount+2);
  // Pointer lock sends deltas and buttons without teleporting the cursor.
  await click(a,'mouse-lock');assert.equal(a.doc.pointerLockElement,surface);
  let lockedCount=b.inputs.length;
  surface.onpointermove({movementX:11,movementY:-7});
  await until(()=>b.inputs.length===lockedCount+1);
  assert.deepEqual(b.inputs.at(-1),{type:'relative',dx:11,dy:-7});
  surface.onpointerdown(pointer(1));surface.onpointerup(pointer(0));
  await until(()=>b.inputs.length===lockedCount+3);
  assert.deepEqual(b.inputs.slice(-2),[{type:'relative-button',button:0,down:true},{type:'relative-button',button:0,down:false}]);
  a.doc.exitPointerLock();await until(()=>b.inputs.at(-1).type==='release');
  assert.equal(a.element('mouse-lock').textContent,'Game mouse: off');
  // Windows shortcut suppresses Ctrl/Alt on the remote side and never forwards W.
  click(a,'control-focus');
  let shortcutCount=b.inputs.length;
  surface.onkeydown(ke('ControlLeft'));surface.onkeydown(ke('AltLeft'));
  surface.onkeydown({...ke('KeyW'),ctrlKey:true,altKey:true});
  surface.onkeyup(ke('KeyW'));surface.onkeyup(ke('AltLeft'));surface.onkeyup(ke('ControlLeft'));
  await until(()=>b.inputs.length===shortcutCount+6);
  assert.deepEqual(b.inputs.slice(shortcutCount).map(e=>[e.code,e.down]),[
    ['ControlLeft',true],['AltLeft',true],['ControlLeft',false],['AltLeft',false],['MetaLeft',true],['MetaLeft',false]
  ]);
  // Auto game mouse waits for a viewer gesture when activation is unavailable.
  b.mouseLock(true);
  await until(()=>a.element('mouse-lock-status').textContent.includes('detected'));
  assert.equal(a.doc.pointerLockElement,null);
  surface.onpointerdown(pointer(1));surface.onpointerup(pointer(0));
  await until(()=>a.doc.pointerLockElement===surface);
  a.element('mouse-sensitivity').value='200';a.element('mouse-sensitivity').oninput();
  assert.equal(a.element('mouse-sensitivity-value').textContent,'200%');
  assert.equal(a.saved.get('control-mouse-sensitivity'),'200');
  surface.onpointermove({movementX:4,movementY:-3});
  await until(()=>b.inputs.at(-1)?.type==='relative'&&b.inputs.at(-1).dx===8);
  assert.deepEqual(b.inputs.at(-1),{type:'relative',dx:8,dy:-6});
  b.mouseLock(false);await until(()=>a.doc.pointerLockElement===null);
  assert.equal(a.element('mouse-lock').textContent,'Game mouse: off');
  assert.equal(a.element('control-focus').textContent,'Release keyboard and mouse');
  // Turning auto off preserves manual mode and ordinary absolute desktop navigation.
  a.element('auto-mouse-lock').checked=false;a.element('auto-mouse-lock').onchange();
  b.mouseLock(true);await sleep(30);
  surface.onpointerdown(pointer(1));surface.onpointerup(pointer(0));
  assert.equal(a.doc.pointerLockElement,null);
  await click(a,'mouse-lock');assert.equal(a.doc.pointerLockElement,surface);
  b.mouseLock(false);await sleep(30);assert.equal(a.doc.pointerLockElement,surface);
  a.doc.exitPointerLock();await until(()=>b.inputs.at(-1).type==='release');
  a.element('auto-mouse-lock').checked=true;a.element('auto-mouse-lock').onchange();
  console.log('PASS: Windows shortcut, saved sensitivity, automatic and manual game mouse modes');

  // Close/reopen in a new tab with no sessionStorage, using durable identity + resume record.
  const old=a;const beforeCapture=b.capture(),beforeStops=b.stops();
  old.close();await until(()=>b.pauses()===1);assert.ok(b.lastCapture().getTracks().every(t=>!t.enabled));
  assert.ok(JSON.parse(old.saved.get('control-resume-v2')).until>Date.now());
  const noResume=new Map(old.saved);noResume.delete('control-resume-v2');
  const wrongTab=device(noResume);await until(()=>wrongTab.element('signal').textContent==='Ready');
  wrongTab.element('contacts').children[0].children[3].onclick();await until(()=>wrongTab.element('session').hidden);
  assert.match(wrongTab.element('message').textContent,/paused control session/);assert.equal(b.capture(),beforeCapture);assert.equal(b.stops(),beforeStops);wrongTab.close();
  // Simulate five hours with the Chromebook closed. No sessionStorage is needed.
  const savedApproval=JSON.parse(old.saved.get('control-resume-v2'));
  assert.ok(savedApproval.until-mockNow()>9.9*3600000);
  assert.equal(savedApproval.until,savedApproval.leaseEndsAt);
  clockOffset+=5*3600000;
  a=device(old.saved,false,new Map());
  await until(()=>!a.element('control-tools').hidden&&a.element('screen').srcObject?.mock);
  assert.equal(b.starts(),1);assert.equal(b.leaseEnd(),originalLease);assert.equal(b.capture(),beforeCapture);assert.equal(b.resumes(),1);assert.equal(b.proofs(),3);assert.equal(b.stops(),beforeStops);assert.ok(b.lastCapture().getTracks().every(t=>t.enabled));
  assert.ok(JSON.parse(a.saved.get('control-resume-v2')).until-mockNow()>4.9*3600000);
  assert.match(a.element('lease-remaining').textContent,/^0[45]:/);
  // Lose internet while the Chromebook and tab remain open for another 30 minutes.
  a.network(false);a.wire().close();await until(()=>b.pauses()===2);
  assert.equal(a.element('viewer-status').hidden,false);
  assert.ok(b.lastCapture().getTracks().every(t=>!t.enabled));
  clockOffset+=30*60000;
  assert.equal(b.starts(),1);assert.equal(b.resumes(),1);
  a.network(true);
  await until(()=>!a.element('control-tools').hidden&&a.element('screen').srcObject?.mock);
  assert.equal(b.starts(),1);assert.equal(b.resumes(),2);assert.equal(b.proofs(),4);assert.equal(b.leaseEnd(),originalLease);
  assert.ok(b.lastCapture().getTracks().every(t=>t.enabled));
  // Pop out by handing the existing approved session to another browser window.
  const main=a;click(main,'popout');assert.match(main.popupURL(),/#viewer$/);assert.equal(main.element('signal').textContent,'In pop-out');assert.equal(main.element('resume-here').hidden,false);
  await until(()=>b.pauses()===3);a=device(main.saved,false,new Map(),true);a.blockAudio(true);
  await until(()=>!a.element('control-tools').hidden&&a.element('screen').srcObject?.mock);assert.ok(a.doc.body.classes.has('popout'));
  assert.equal(b.starts(),1);assert.equal(b.leaseEnd(),originalLease);assert.equal(b.capture(),beforeCapture);assert.equal(b.resumes(),3);assert.equal(b.proofs(),5);
  await until(()=>a.element('sound').textContent==='Enable sound');a.blockAudio(false);click(a,'sound');await until(()=>a.element('sound').textContent==='Mute sound');
  a.element('input-surface').onkeydown(ke('KeyB'));await until(()=>b.inputs.at(-1)?.code==='KeyB');
  const expiredStore=new Map(a.saved);
  click(b,'end');await until(()=>a.element('session').hidden);assert.equal(a.sessionSaved.size,0);assert.equal(a.saved.has('control-resume-v2'),false);assert.equal(a.element('lease-panel').hidden,true);assert.equal(a.element('remote-audio').srcObject,null);assert.ok(b.stops()>0);assert.equal(a.pendingFrames(),0);assert.equal(a.pendingVideoFrames(),0);assert.equal(a.element('screen').srcObject,null);assert.equal(a.element('desktop').width,960);
  // Unlimited is selected locally each time and represented explicitly on
  // both devices. It survives the old 12-hour limit, but a disconnected
  // viewer can resume only within a short authenticated window.
  control();await until(()=>b.element('accept').textContent==='Approve control'&&!b.element('accept').hidden);
  assert.equal(b.element('session-limit').value,'30');
  b.element('session-limit').value='unlimited';await click(b,'accept');
  await until(()=>!a.element('control-tools').hidden&&a.element('lease-remaining').textContent==='Unlimited');
  assert.equal(b.selectedMinutes(),'unlimited');assert.equal(b.leaseEnd(),Infinity);
  assert.equal(b.element('lease-remaining').textContent,'Unlimited');
  assert.match(a.element('tool-handle').textContent,/Unlimited/);
  clockOffset+=13*3600000;
  a.element('input-surface').onkeydown(ke('KeyC'));await until(()=>b.inputs.at(-1)?.code==='KeyC');
  const unlimitedStore=a.saved;
  a.close();await until(()=>b.pauses()===4);
  const unlimitedRecord=JSON.parse(unlimitedStore.get('control-resume-v2'));
  assert.equal(unlimitedRecord.unlimited,true);assert.ok(unlimitedRecord.until-mockNow()<=5*60000);
  clockOffset+=60000;a=device(unlimitedStore);
  await until(()=>!a.element('control-tools').hidden&&a.element('lease-remaining').textContent==='Unlimited');
  assert.equal(b.leaseEnd(),Infinity);
  // A native emergency stop ends the session, clears reconnect permissions,
  // and reports the stop to the controller. A new request needs approval.
  b.emergencyStop();await until(()=>a.element('session').hidden);
  assert.match(a.element('message').textContent,/stopped on the PC/);
  assert.equal(a.saved.has('control-resume-v2'),false);assert.equal(b.leaseEnd(),0);
  control();await until(()=>b.element('accept').textContent==='Approve control'&&!b.element('accept').hidden);
  assert.equal(b.element('session-limit').value,'30');click(b,'end');await until(()=>a.element('session').hidden);
  console.log('PASS: unlimited local approval, reconnect grace, native emergency stop and new approval requirement');
  a.close();b.close();
  // Reopening after the original 10-hour deadline must discard the stale record.
  clockOffset+=6*3600000;
  const expired=device(expiredStore);await until(()=>expired.element('signal').textContent==='Ready');
  assert.equal(expired.saved.has('control-resume-v2'),false);expired.close();
  console.log('PASS: five-hour closed-device resume and 30-minute offline-tab resume without extending the original approval; expired records rejected');
  console.log('PASS: verified control request, signed locator repair, duplicate-tab safety, distinct rejection reasons, local 10-hour duration selection, synchronized countdown, viewer focus and host stop');
  console.log('PASS: closed-tab and pop-out reconnect resume the approved capture, pause tracks, sound and autoplay controls, mouse lock, explicit stop clears resume state');
  console.log('PASS: five-digit locator, default closed pairing, both fingerprint confirmations, saved identity, explicit capture consent, decline, revocation, pinned-key mismatch.');
})().catch(e=>{console.error(e);process.exitCode=1});

