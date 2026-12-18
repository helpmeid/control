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
