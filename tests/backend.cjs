'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),s=require('../backend/security.cjs'),billing=require('../backend/billing.cjs'),db=require('../backend/db.cjs'),handler=require('../api/labs.js');
test('salted password hash and MFA encryption/replay',async()=>{
 const p=await s.password('long-test-password');assert(await s.verify('long-test-password',p));assert(!await s.verify('wrong',p));
 assert.notEqual(p,await s.password('long-test-password'));
 const key=crypto.randomBytes(32).toString('hex'),secret=Buffer.from('test-secret'),box=s.seal(secret,key);
 assert.deepEqual(s.open(box,key),secret);assert.throws(()=>s.open(box,'a'.repeat(64)));
 const step=10000,code=s.otp(secret,step);assert.equal(s.checkOtp(secret,code,step-1,step*30000),step);assert.equal(s.checkOtp(secret,code,step,step*30000),null);
});
test('trial alias normalization and webhook signatures, no live mode',()=>{
 assert.equal(s.trialEmail('a.b+foo@gmail.com'),'ab@gmail.com');assert.equal(s.trialEmail('ab@googlemail.com'),'ab@gmail.com');
 const old=process.env.LABS_STRIPE_TEST_KEY;process.env.LABS_STRIPE_TEST_KEY='sk_live_fake';assert.equal(billing.configured(),false);delete process.env.LABS_STRIPE_TEST_KEY;if(old)process.env.LABS_STRIPE_TEST_KEY=old;
 const secret='whsec_test',ts=Math.floor(Date.now()/1000),sign=raw=>'t='+ts+',v1='+crypto.createHmac('sha256',secret).update(ts+'.').update(raw).digest('hex');
 const valid=Buffer.from(JSON.stringify({id:'evt_1',livemode:false}));assert.equal(billing.event(valid,sign(valid),secret).id,'evt_1');
 const live=Buffer.from(JSON.stringify({id:'evt_2',livemode:true}));assert.throws(()=>billing.event(live,sign(live),secret));assert.throws(()=>billing.event(valid,sign(live),secret));
});
async function request(body,headers={},method='POST'){
 let status=200,data;await handler({method,headers:{origin:'https://labs.launchlinedevelopment.com','content-type':'application/json',...headers},body},{setHeader(){},status(n){status=n;return this},json(x){data=x;return this}});return {status,data};
}
test('closed registration, cross-origin, no admin or internal access without credentials',async()=>{
 const old=db.query;db.query=async()=>({rows:[]});
 try{
  assert.equal((await request({scope:'admin',op:'overview'})).status,401);
  assert.equal((await request({scope:'axel',op:'resolve',digest:'a'.repeat(64)})).status,403);
  assert.equal((await request({scope:'auth',op:'register'})).status,401);
  assert.equal((await request({scope:'auth',op:'me'},{origin:'https://evil.test'})).status,403);
  assert.equal((await request({}, {},'GET')).status,405);
 }finally{db.query=old}
});
test('shared budget denies over-cap reservations, serializes reservation and settles once',async()=>{
 const service=require('../backend/service.cjs'),old=db.tx;
 const id='00000000-0000-4000-8000-000000000001';
 let spent=24999000,hold=false,settled=false;
 let calls=[];
 db.tx=async fn=>fn(async (sql,args=[])=>{
  calls.push(sql);
  if(sql.includes('pg_advisory_xact_lock'))return {rows:[]};
  if(sql.includes('SELECT global_micros'))return {rows:[{global_micros:25000000,ai_enabled:true}]};
  if(sql.includes('AS spent'))return {rows:[{spent}]};
  if(sql.includes('INSERT INTO labs.global_usage_holds')){hold=true;spent+=args[0];return {rows:[{id}]}};
  if(sql.includes('UPDATE labs.global_usage_holds')){if(settled)return {rowCount:0};settled=true;return {rowCount:1}};
  throw Error('Unexpected query '+sql);
 });
 try{
  await assert.rejects(()=>service.service({op:'global.reserve',cost:1001}),e=>e.status===429);
  assert.equal(hold,false);assert.match(calls[0],/pg_advisory_xact_lock/);
  assert.equal((await service.service({op:'global.reserve',cost:1000})).hold,id);
  await assert.rejects(()=>service.service({op:'global.reserve',cost:1}),e=>e.status===429);
  await service.service({op:'global.settle',hold:id,actual:500});
  await assert.rejects(()=>service.service({op:'global.settle',hold:id,actual:0}),e=>e.status===409);
 }finally{db.tx=old}
});
