'use strict';
// Run offline with a migration-owner connection and stdin JSON.
// Never check input into Git.
const fs=require('fs'),sec=require('./security.cjs'),db=require('./db.cjs');
(async()=>{
 const input=JSON.parse(fs.readFileSync(0,'utf8')),email=sec.email(input.email);
 if(!email)throw Error('Invalid owner enrollment');
 const hash=await sec.password(input.password);
 await db.tx(async q=>{
  await q("SELECT pg_advisory_xact_lock(hashtext('labs-owner-enrollment'))");
  if((await q("SELECT 1 FROM labs.accounts WHERE role='owner'")).rowCount)throw Error('Owner already exists');
  const r=await q("INSERT INTO labs.accounts(email,password_hash,email_verified_at,role) VALUES($1,$2,now(),'owner') RETURNING id",[email,hash]);
  await q("INSERT INTO labs.audit(actor,action) VALUES($1,'owner.enroll')",[r.rows[0].id]);
 });
 console.log('Owner enrolled');process.exit(0);
})().catch(e=>{console.error('Enrollment failed:',e.message);process.exit(1)});
