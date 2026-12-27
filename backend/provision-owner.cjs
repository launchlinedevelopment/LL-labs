'use strict';
// Run offline with a migration-owner connection, MFA encryption key, and stdin JSON.
// Never check input into Git. Seed a standard authenticator with the supplied 20+ byte secret.
const fs=require('fs'),sec=require('./security.cjs'),db=require('./db.cjs');
(async()=>{
 const input=JSON.parse(fs.readFileSync(0,'utf8')),email=sec.email(input.email);
 if(!email||!/^[a-f0-9]{40,128}$/.test(input.totpSecretHex||''))throw Error('Invalid owner enrollment');
 const secret=Buffer.from(input.totpSecretHex,'hex');
 if(sec.checkOtp(secret,input.otp)===null)throw Error('Authenticator code verification failed');
 const hash=await sec.password(input.password),cipher=sec.seal(secret,process.env.LABS_MFA_KEY);
 await db.tx(async q=>{
  await q("SELECT pg_advisory_xact_lock(hashtext('labs-owner-enrollment'))");
  if((await q("SELECT 1 FROM labs.accounts WHERE role='owner'")).rowCount)throw Error('Owner already exists');
  const r=await q("INSERT INTO labs.accounts(email,password_hash,email_verified_at,role,totp_cipher) VALUES($1,$2,now(),'owner',$3) RETURNING id",[email,hash,cipher]);
  await q("INSERT INTO labs.audit(actor,action) VALUES($1,'owner.enroll')",[r.rows[0].id]);
 });
 console.log('Owner enrolled');process.exit(0);
})().catch(e=>{console.error('Enrollment failed:',e.message);process.exit(1)});
