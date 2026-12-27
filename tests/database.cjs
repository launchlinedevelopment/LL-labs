'use strict';
// Real PostgreSQL integration check, rolled back unconditionally. No payment/provider calls.
const assert=require('node:assert/strict'),db=require('../backend/db.cjs'),s=require('../backend/service.cjs'),sec=require('../backend/security.cjs');
async function main(){
 if(process.env.VERCEL_ENV!=='preview'||!process.env.LABS_DATABASE_URL){console.log('Database integration skipped outside configured previews.');return;}
 const oldTx=db.tx,oldQuery=db.query,rollback=new Error('rollback successful fixture');
 try{
  await oldTx(async q=>{
   const permissions=(await q("SELECT current_database() AS db,current_user AS role,has_table_privilege(current_user,'labs.audit','UPDATE') AS audit_update,has_table_privilege(current_user,'labs.audit','DELETE') AS audit_delete")).rows[0];
   assert.equal(permissions.db,'launchline_labs');assert.equal(permissions.role,'launchline_labs_app');assert(!permissions.audit_update&&!permissions.audit_delete);
   const p=(await q("SELECT * FROM labs.policies WHERE product='axel' FOR UPDATE")).rows[0];
   assert.deepEqual([p.pro_cents,p.extra_cents,p.display_cents,p.pro_micros,p.extra_micros,p.trial_micros,p.pool_micros,p.trial_days,p.trials_open],[1000,1500,500,1500000,3000000,250000,10000000,7,false]);
   db.tx=async fn=>fn(q);db.query=q;
   const mail=sec.token().slice(0,20),owner=(await q("INSERT INTO labs.accounts(email,role,email_verified_at) VALUES($1,'owner',now()) RETURNING id,role",[mail+'@example.invalid'])).rows[0];
   const req={headers:{'x-real-ip':'integration-fixture'}};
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
   const d=await s.customer(customer,{op:'display.pair',...mbody,label:'Test screen',mode:'desktop'});
   assert.equal((await s.pair(req,{code:d.pairingCode})).id,d.id);
   await assert.rejects(()=>s.pair(req,{code:d.pairingCode}),e=>e.status===403);
   await s.customer(customer,{op:'display.revoke',...mbody,id:d.id});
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
 finally{db.tx=oldTx;db.query=oldQuery;}
 const state=(await oldQuery("SELECT (SELECT count(*) FROM labs.accounts) AS accounts,(SELECT enabled FROM labs.products WHERE slug='axel') AS enabled,(SELECT trials_open FROM labs.policies WHERE product='axel') AS trials_open")).rows[0];
 assert.equal(Number(state.accounts),0);assert.equal(state.enabled,false);assert.equal(state.trials_open,false);
 console.log('No fixture accounts persisted. AXEL and trial enrollment remain closed.');
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e.message);process.exit(1)});
