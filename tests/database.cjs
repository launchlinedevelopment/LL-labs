'use strict';
// Real PostgreSQL integration check, rolled back unconditionally. No payment/provider calls.
const assert=require('node:assert/strict'),db=require('../backend/db.cjs'),s=require('../backend/service.cjs'),sec=require('../backend/security.cjs');
async function main(){
 if(process.env.VERCEL_ENV!=='preview'||!process.env.LABS_DATABASE_URL){console.log('Database integration skipped outside configured previews.');return;}
 const oldTx=db.tx,oldQuery=db.query,rollback=new Error('rollback successful fixture');
 const existing=(await oldQuery('SELECT count(*) AS n FROM labs.accounts')).rows[0];
 const fixture=sec.token(),digest=sec.hash(fixture);
 try{
  await oldTx(async q=>{
   db.tx=async fn=>fn(q);db.query=q;
   const actor={role:'owner',id:null},id='preview',op='access.set';
   const before=await s.admin(actor,{op:'access.get',id});
   const body={op,id,rules:{computer:'grant',vision:'deny'},release:true,version:before.version};
   await assert.rejects(()=>s.admin({role:'admin'},body),e=>e.status===403);
   await assert.rejects(()=>s.admin(actor,{...body,rules:{bad:'grant'}}),e=>e.status===400);
   await s.admin(actor,body);
   await assert.rejects(()=>s.admin(actor,body),e=>e.status===409);
   assert.equal((await s.service({op:'preview.access'})).rules.vision,'deny');
   const claim=hash=>s.service({op:'computer.claim',membership:id,hash});
   assert((await claim(digest)).allowed);assert((await claim(digest)).allowed);assert(!(await claim(sec.hash('other'))).allowed);
   await s.admin(actor,{...body,rules:{computer:'deny'},version:(await s.admin(actor,{op:'access.get',id})).version});
   assert(!(await claim(digest)).allowed);
   throw rollback;
  });
 }catch(e){if(e!==rollback)throw e}finally{db.query=oldQuery;db.tx=oldTx}
 console.log('Access overrides, role denial, stale edits, display binding and removal verified in rolled-back transaction.');
 if(Number(existing.n)!==0){console.log('Fixture mutation test skipped because real accounts are enrolled.');return;}
 const oldSetup=Object.fromEntries(['LABS_OWNER_SETUP_HASH','LABS_OWNER_SETUP_EMAIL','LABS_OWNER_SETUP_UNTIL'].map(key=>[key,process.env[key]]));
 try{
  await oldTx(async q=>{
   const permissions=(await q("SELECT current_database() AS db,current_user AS role,has_table_privilege(current_user,'labs.audit','UPDATE') AS audit_update,has_table_privilege(current_user,'labs.audit','DELETE') AS audit_delete")).rows[0];
   assert.equal(permissions.db,'launchline_labs');assert.equal(permissions.role,'launchline_labs_app');assert(!permissions.audit_update&&!permissions.audit_delete);
   const p=(await q("SELECT * FROM labs.policies WHERE product='axel' FOR UPDATE")).rows[0];
   assert.deepEqual([p.pro_cents,p.extra_cents,p.display_cents,p.pro_micros,p.extra_micros,p.trial_micros,p.pool_micros,p.trial_days,p.trials_open],[1000,1500,500,1500000,3000000,250000,10000000,7,false]);
   db.tx=async fn=>fn(q);db.query=q;
   const mail=sec.token().slice(0,20),req={headers:{'x-real-ip':'integration-fixture'}},code=sec.token();
   process.env.LABS_OWNER_SETUP_HASH=sec.hash(code);
   process.env.LABS_OWNER_SETUP_EMAIL=mail+'@example.invalid';
   process.env.LABS_OWNER_SETUP_UNTIL=String(Date.now()+60000);
   const setupInput={email:process.env.LABS_OWNER_SETUP_EMAIL,password:'owner-test-password',code:' '+code.toUpperCase()+' '};
   const headers={};assert((await s.setupStatus()).available);
   await assert.rejects(()=>s.setup(req,{setHeader(){}},{...setupInput,code:'a'.repeat(64)}),e=>e.status===403);
   await s.setup(req,{setHeader:(k,v)=>headers[k]=v},setupInput);
   const owner=await s.actor({headers:{cookie:headers['Set-Cookie'].split(';')[0]}});
   assert.equal(owner.role,'owner');assert(!(await s.setupStatus()).available);
   await assert.rejects(()=>s.setup(req,{setHeader(){}},setupInput),e=>e.status===409);
   await assert.rejects(()=>s.login(req,{setHeader(){}},{email:setupInput.email,password:'wrong-password'}),e=>e.status===401);
   const loginHeaders={};await s.login(req,{setHeader:(k,v)=>loginHeaders[k]=v},{email:setupInput.email,password:setupInput.password});
   assert.equal((await s.actor({headers:{cookie:loginHeaders['Set-Cookie'].split(';')[0]}})).role,'owner');
   const staffMail=mail+'-staff@example.invalid';
   const inviteStaff=await s.admin(owner,{op:'staff.invite',email:staffMail,role:'support'});
   const staffHeaders={};
   await s.staffAccept(req,{setHeader:(k,v)=>staffHeaders[k]=v},{...setupInput,email:staffMail,code:inviteStaff.invitation});
   const staff=await s.actor({headers:{cookie:staffHeaders['Set-Cookie'].split(';')[0]}});
   assert.equal(staff.role,'support');assert.equal((await s.admin(staff,{op:'tickets'})).tickets.length,0);
   await assert.rejects(()=>s.admin(staff,{op:'overview'}),e=>e.status===403);
   await assert.rejects(()=>s.admin(staff,{op:'team'}),e=>e.status===403);
   assert.equal((await s.admin(owner,{op:'team'})).team.length,2);
   await s.admin(owner,{op:'staff.disable',id:staff.id});
   await assert.rejects(()=>s.actor({headers:{cookie:staffHeaders['Set-Cookie'].split(';')[0]}}),e=>e.status===401);

   await assert.rejects(()=>s.admin(owner,{op:'invite',product:'axel',email:mail+'@gmail.com',plan:'extra',trial:true}),e=>e.status===403);
   // The changes stay inside the same transaction and are never committed.
   await q("UPDATE labs.products SET enabled=true WHERE slug='axel'");
   await q("UPDATE labs.policies SET trials_open=true WHERE product='axel'");
   const invitation=await s.admin(owner,{op:'invite',product:'axel',email:mail+'@gmail.com',plan:'extra',trial:true});
   assert(invitation.accessCode&&invitation.invitation);
   assert.equal((await s.service({op:'resolve',digest:sec.hash(invitation.accessCode)})).member,null);
   await s.accept(req,{token:invitation.invitation,password:'test integration only'});
   await assert.rejects(()=>s.accept(req,{token:invitation.invitation,password:'test integration only'}),e=>e.status===403);
   await assert.rejects(()=>s.admin(owner,{op:'invite',product:'axel',email:mail+'+retry@gmail.com',plan:'extra',trial:true}),e=>e.status===409);
   const m=(await s.service({op:'resolve',digest:sec.hash(invitation.accessCode)})).member;
   assert.equal(m.id,invitation.membership);assert(m.central&&m.trial);
   let resHeaders={};await s.login(req,{setHeader:(k,v)=>resHeaders[k]=v},{email:mail+'@gmail.com',password:'test integration only'});
   const customer=await s.actor({headers:{cookie:resHeaders['Set-Cookie'].split(';')[0]}});
   assert.equal(customer.role,'customer');
   await assert.rejects(()=>s.admin(customer,{op:'overview'}),e=>e.status===403);
   const mbody={membership:m.id};
   const hold=await s.service({op:'reserve',...mbody,cost:240000});
   await assert.rejects(()=>s.service({op:'reserve',...mbody,cost:11000}),e=>e.status===429);
   await s.service({op:'settle',...mbody,hold:hold.hold,actual:5000});
   await assert.rejects(()=>s.service({op:'settle',...mbody,hold:hold.hold,actual:0}),e=>e.status===409);
   assert.equal((await s.service({op:'summary',...mbody})).remaining,98);
   assert.equal((await s.admin(owner,{op:'displays'})).displays.length,0);
   assert.equal((await s.admin(owner,{op:'overview'})).products[0].slug,'axel');
   assert.equal((await s.admin(owner,{op:'usage'})).daily.length,1);
   const d=await s.customer(customer,{op:'display.pair',...mbody,label:'Test screen',mode:'desktop'});
   assert.equal((await s.pair(req,{code:d.pairingCode})).id,d.id);
   await assert.rejects(()=>s.pair(req,{code:d.pairingCode}),e=>e.status===403);
   assert.equal((await s.admin(owner,{op:'displays'})).displays[0].id,d.id);
   await s.admin(owner,{op:'display.revoke',id:d.id});
   const ticket=await s.customer(customer,{op:'ticket',...mbody,subject:'Test',body:'Integration fixture'});
   await s.admin(owner,{op:'ticket.resolve',id:ticket.id});
   await s.admin(owner,{op:'policy',product:'axel',values:{trial_micros:5000}});
   await assert.rejects(()=>s.service({op:'reserve',...mbody,cost:500}),e=>e.status===429);
   await s.admin(owner,{op:'revoke',id:m.id});
   assert.equal((await s.service({op:'resolve',digest:sec.hash(invitation.accessCode)})).member,null);
   assert((await s.admin(owner,{op:'audit'})).events.some(e=>e.action==='membership.invite'));
   console.log('Labs PostgreSQL verified: restricted role, seeded pricing, invite acceptance, session, trial duplicate, allowance, settlement, role checks, pairing, tickets, adjustable cap, revocation, audit. Rolling back fixtures.');
   throw rollback;
  });
 }catch(e){if(e!==rollback)throw e;}
 finally{db.tx=oldTx;db.query=oldQuery;for(const [k,v] of Object.entries(oldSetup)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
 const state=(await oldQuery("SELECT (SELECT count(*) FROM labs.accounts) AS accounts,(SELECT enabled FROM labs.products WHERE slug='axel') AS enabled,(SELECT trials_open FROM labs.policies WHERE product='axel') AS trials_open")).rows[0];
 assert.equal(Number(state.accounts),0);assert.equal(state.enabled,false);assert.equal(state.trials_open,false);
 console.log('No fixture accounts persisted. AXEL and trial enrollment remain closed.');
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e.message);process.exit(1)});
