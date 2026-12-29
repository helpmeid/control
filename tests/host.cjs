const assert=require('node:assert/strict');
const {validate}=require('../windows/input.cjs');
assert.deepEqual(validate({type:'move',x:0,y:1}),{type:'move',x:0,y:1});
for(const incoming of [null,{type:'move',x:NaN,y:.5},{type:'move',x:1.1,y:.5},{type:'key',code:'Unidentified',down:true},{type:'key',code:'KeyA',down:'true'},{type:'button',x:0,y:0,button:5,down:true},{type:'shell',command:'anything'}])assert.equal(validate(incoming),null);
assert.deepEqual(validate({type:'key',code:'KeyA',down:true}),{type:'key',code:'KeyA',down:true});
assert.deepEqual(validate({type:'release',extra:'ignored'}),{type:'release'});
for(const code of ['Escape','MetaLeft','MetaRight'])assert.deepEqual(validate({type:'key',code,down:true}),{type:'key',code,down:true});
console.log('PASS: native input schema allow-list and bounds');



assert.deepEqual(validate({type:'relative',dx:20,dy:-10}),{type:'relative',dx:20,dy:-10});
assert.deepEqual(validate({type:'relative-button',button:0,down:true}),{type:'relative-button',button:0,down:true});
for(const d of [{type:'relative',dx:8193,dy:0},{type:'relative',dx:1.5,dy:0},{type:'relative',dx:0,dy:Infinity},{type:'relative-button',button:4,down:true}])assert.equal(validate(d),null);

// Disconnection never creates or extends an approved deadline, and only local
// allow-listed selections can create it.
const {SESSION_MINUTES,UNLIMITED_RECONNECT_MS,sessionDuration,remainingSession,sessionStatus,pauseDeadline}=require('../windows/session.cjs');
assert.deepEqual(SESSION_MINUTES,[30,60,120,240,480,600,720]);
assert.equal(sessionDuration(600),10*60*60*1000);
for(const invalid of ['600',null,undefined,0,-1,31,721,NaN,Infinity])assert.equal(sessionDuration(invalid),0);
const now=1000000,end=now+sessionDuration(600);
assert.equal(remainingSession(end,now+3600000),9*3600000);
assert.equal(remainingSession(end,end+1),0);
assert.equal(pauseDeadline(end,now),end);
assert.equal(pauseDeadline(end,now+5*3600000),end);
assert.equal(pauseDeadline(end,end-60000),end);
assert.equal(pauseDeadline(end,end),0);
assert.equal(pauseDeadline(end,end+1),0);
assert.equal(pauseDeadline(NaN,now),0);
console.log('PASS: approved time-limit allow-list and reconnect until original hard deadline');

assert.equal(sessionDuration('unlimited'),Infinity);
assert.equal(remainingSession(Infinity,now),Infinity);
assert.deepEqual(sessionStatus(Infinity,now),{unlimited:true});
assert.deepEqual(sessionStatus(end,now),{remainingMs:10*60*60*1000});
assert.equal(pauseDeadline(Infinity,now),now+UNLIMITED_RECONNECT_MS);
assert.equal(UNLIMITED_RECONNECT_MS,5*60*1000);
assert.deepEqual(JSON.parse(JSON.stringify(sessionStatus(Infinity,now))),{unlimited:true});
console.log('PASS: explicit unlimited consent, serializable lease status and bounded reconnect window');
