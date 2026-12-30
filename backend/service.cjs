'use strict';
const db=require('./db.cjs'),sec=require('./security.cjs'),billing=require('./billing.cjs');
class Http extends Error{constructor(status,message){super(message);this.status=status}}
const need=(ok,status=400,message='Invalid request')=>{if(!ok)throw new Http(status,message)};
const first=r=>r.rows[0];
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x);
const slug=x=>typeof x==='string'&&/^[a-z][a-z0-9-]{1,39}$/.test(x);
const str=(x,n)=>typeof x==='string'&&x.trim().length>0&&x.length<=n;
const hashToken=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)?sec.hash(x):'invalid';
async function rate(key,max,seconds=900){
 const r=first(await db.query(`INSERT INTO labs.rate_limits(bucket,count,expires_at) VALUES($1,1,now()+$2*interval '1 second') ON CONFLICT(bucket) DO UPDATE SET count=CASE WHEN labs.rate_limits.expires_at<=now() THEN 1 ELSE LEAST(labs.rate_limits.count+1,1000000) END, expires_at=CASE WHEN labs.rate_limits.expires_at<=now() THEN excluded.expires_at ELSE labs.rate_limits.expires_at END RETURNING count`,[sec.hash(key),seconds]));
 if(Math.random()<.01)await db.query("DELETE FROM labs.rate_limits WHERE expires_at<now()-interval '1 day'");
 need(r.count<=max,429,'Too many attempts. Try later.');
}
const audit=(q,actor,action,product,target,detail={})=>q('INSERT INTO labs.audit(actor,action,product,target,detail) VALUES($1,$2,$3,$4,$5)',[actor,action,product,target,JSON.stringify(detail)]);
async function session(q,id){const raw=sec.token();await q("INSERT INTO labs.tokens(digest,account,purpose,expires_at) VALUES($1,$2,'session',now()+interval '8 hours')",[sec.hash(raw),id]);return raw;}
async function actor(req){
 const raw=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('__Host-labs_session='))?.slice('__Host-labs_session='.length);
 const a=first(await db.query(`SELECT a.id,a.role,a.email FROM labs.tokens t JOIN labs.accounts a ON a.id=t.account WHERE t.digest=$1 AND purpose='session' AND consumed_at IS NULL AND expires_at>now() AND NOT a.disabled`,[hashToken(raw)]));
 need(a,401,'Sign in required');return a;
}
function cookie(res,raw){res.setHeader('Set-Cookie','__Host-labs_session='+raw+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+ (raw?28800:0));}
async function login(req,res,b){
 const mail=sec.email(b.email);need(mail&&str(b.password,128));
 // Use platform-supplied client IP plus account-specific limit; persistent across instances.
 await rate('login-ip:'+String(req.headers['x-real-ip']||'unknown').slice(0,64),30);
 await rate('login-email:'+mail,8);
 const a=first(await db.query('SELECT * FROM labs.accounts WHERE email=$1',[mail]));
 need(await sec.verify(b.password,a?.password_hash)&&a&&!a.disabled&&a.email_verified_at,401,'Invalid sign-in');
 const raw=await db.tx(async q=>{
  const locked=first(await q('SELECT * FROM labs.accounts WHERE id=$1 FOR UPDATE',[a.id]));
  need(locked&&!locked.disabled&&locked.password_hash===a.password_hash,401,'Invalid sign-in');
  await audit(q,a.id,'login',null,null);return session(q,a.id);
 });
 cookie(res,raw);return {role:a.role};
}
// One-time owner enrollment is disabled unless a server-held secret and expiry are configured.
function setupConfig(){
 const digest=(process.env.LABS_OWNER_SETUP_HASH||'').trim().toLowerCase();
 const mail=sec.email(process.env.LABS_OWNER_SETUP_EMAIL);
 const expires=Number((process.env.LABS_OWNER_SETUP_UNTIL||'').trim());
 return {mail,digest,available:!!mail&&/^[a-f0-9]{64}$/.test(digest)&&Date.now()<expires};
}
async function setupStatus(){
 if(!setupConfig().available)return {available:false};
 const existing=first(await db.query("SELECT EXISTS (SELECT 1 FROM labs.accounts WHERE role='owner') AS enrolled"));
 return {available:!existing.enrolled};
}
async function setup(req,res,b){
 await rate('setup-ip:'+String(req.headers['x-real-ip']||'unknown').slice(0,64),8);
 await rate('setup-owner-attempts',40);
 const mail=sec.email(b.email),config=setupConfig();
 const code=typeof b.code==='string'?b.code.trim().toLowerCase():'';
 need(config.available,403,'Owner setup is unavailable. The setup code may have expired.');
 need(mail&&mail===config.mail&&sec.safe(hashToken(code),config.digest),403,'Incorrect email or setup code.');
 let pw;try{pw=await sec.password(b.password)}catch{throw new Http(400,'Password must be 12–128 characters')}
 const raw=await db.tx(async q=>{
  await q("SELECT pg_advisory_xact_lock(hashtext('labs-owner-enrollment'))");
  need(!(await q("SELECT 1 FROM labs.accounts WHERE role='owner'")).rowCount,409,'Owner is already enrolled');
  const a=first(await q("INSERT INTO labs.accounts(email,password_hash,email_verified_at,role) VALUES($1,$2,now(),'owner') RETURNING id",[mail,pw]));
  await audit(q,a.id,'owner.enroll',null,null);return session(q,a.id);
 });
 cookie(res,raw);return {role:'owner'};
}
async function staffAccept(req,res,b){
 await rate('staff-enroll:'+String(req.headers['x-real-ip']||'unknown').slice(0,64),8);
 const digest=hashToken(typeof b.code==='string'?b.code.trim():null);need(digest!=='invalid'&&sec.email(b.email),400,'Invalid enrollment');
 let pw;try{pw=await sec.password(b.password)}catch{throw new Http(400,'Password must be 12–128 characters')}
 const raw=await db.tx(async q=>{
  const t=first(await q("SELECT t.*,a.email,a.role,a.disabled FROM labs.tokens t JOIN labs.accounts a ON a.id=t.account WHERE t.digest=$1 AND t.purpose='invite' AND t.consumed_at IS NULL AND t.expires_at>now() AND a.role IN ('admin','support') AND a.password_hash IS NULL FOR UPDATE OF t,a",[digest]));
  need(t&&!t.disabled&&t.email===sec.email(b.email),403,'Staff invitation expired or unavailable');
  await q('UPDATE labs.accounts SET password_hash=$2,email_verified_at=now() WHERE id=$1',[t.account,pw]);
  await q('UPDATE labs.tokens SET consumed_at=now() WHERE account=$1 AND consumed_at IS NULL',[t.account]);
  await audit(q,t.account,'staff.enroll',null,null);return session(q,t.account);
 });
 cookie(res,raw);return {ok:true};
}
async function accept(req,b){
 await rate('accept:'+String(req.headers['x-real-ip']||'unknown').slice(0,64),20);
 const digest=hashToken(b.token);need(digest!=='invalid');
 let pw;try{pw=await sec.password(b.password)}catch{throw new Http(400,'Password must be 12–128 characters')}
 return db.tx(async q=>{
  const t=first(await q("SELECT t.*,a.role,a.disabled FROM labs.tokens t JOIN labs.accounts a ON a.id=t.account WHERE digest=$1 AND purpose IN ('invite','reset') AND consumed_at IS NULL AND expires_at>now() FOR UPDATE OF t,a",[digest]));
  need(t&&!t.disabled&&t.role==='customer',403,'Invitation expired or unavailable');
  await q('UPDATE labs.accounts SET password_hash=$2,email_verified_at=COALESCE(email_verified_at,now()) WHERE id=$1',[t.account,pw]);
  await q('UPDATE labs.tokens SET consumed_at=now() WHERE account=$1 AND consumed_at IS NULL',[t.account]);
  await audit(q,t.account,t.purpose==='invite'?'invite.accept':'password.reset',null,null);return {accepted:true};
 });
}
async function invite(a,b){
 const mail=sec.email(b.email);need(mail&&slug(b.product)&&['pro','extra'].includes(b.plan)&&typeof b.trial==='boolean');
 const invitation=sec.token(),access='labs-'+sec.token();
 return db.tx(async q=>{
  const policy=first(await q('SELECT p.*,pr.enabled FROM labs.policies p JOIN labs.products pr ON pr.slug=p.product WHERE p.product=$1 FOR UPDATE',[b.product]));
  need(policy,404,'Unknown product');need(!b.trial||policy.trials_open,403,'Trials are closed');
  if(b.trial)need(b.plan==='extra',400,'Trials use Extra');
  let account=first(await q("INSERT INTO labs.accounts(email) VALUES($1) ON CONFLICT(email) DO NOTHING RETURNING id,role",[mail]));
  if(!account)account=first(await q('SELECT id,role,email_verified_at FROM labs.accounts WHERE email=$1 FOR UPDATE',[mail]));
  need(account.role==='customer',403,'Cannot invite staff as customers');
  if(b.trial){let c=await q('INSERT INTO labs.trial_claims(product,email_hash) VALUES($1,$2) ON CONFLICT DO NOTHING',[b.product,sec.hash(sec.trialEmail(mail))]);need(c.rowCount===1,409,'Trial already issued');}
  const m=first(await q(`INSERT INTO labs.memberships(product,account,plan,trial,starts_at,ends_at,access_hash) VALUES($1,$2,$3,$4,now(),now()+$5*interval '1 day',$6) ON CONFLICT(product,account) DO NOTHING RETURNING id`,[b.product,account.id,b.plan,b.trial,b.trial?policy.trial_days:30,sec.hash(access)]));
  need(m,409,'Account already has product access');
  if(!account.email_verified_at)await q("INSERT INTO labs.tokens(digest,account,purpose,expires_at) VALUES($1,$2,'invite',now()+interval '24 hours')",[sec.hash(invitation),account.id]);
  await audit(q,a.id,'membership.invite',b.product,m.id,{trial:b.trial,plan:b.plan});
  return {membership:m.id,invitation:account.email_verified_at?null:invitation,accessCode:access,delivery:'Send invitation securely to the verified intended email. No email is sent by this endpoint.'};
 });
}
const accessKeys=['extra','computer','vision','analyze','scores','personalize','detailed','devices','weather','ai','music','live','room','studio','projector','layouts'];
async function readAccess(id){
 const row=first(await db.query('SELECT version,rules,screen_hash IS NOT NULL AS bound FROM labs.axel_access WHERE subject=$1',[id]));
 return row||{version:0,rules:{},bound:false};
}
async function featureAdmin(a,b){
 need(a.role==='owner',403,'Owner access required');
 need(b.id==='preview'||uuid(b.id));
 if(b.id!=='preview')need(first(await db.query("SELECT id FROM labs.memberships WHERE id=$1 AND product='axel'",[b.id])),404,'AXEL membership missing');
 if(b.op==='access.get')return readAccess(b.id);
 need(b.rules&&typeof b.rules==='object'&&!Array.isArray(b.rules)&&Object.entries(b.rules).every(([k,v])=>accessKeys.includes(k)&&['grant','deny'].includes(v)));
 need(Number.isSafeInteger(b.version)&&b.version>=0&&typeof b.release==='boolean');
 return db.tx(async q=>{
  await q('SELECT pg_advisory_xact_lock(hashtext($1))',['access/'+b.id]);
  const before=first(await q('SELECT version,rules FROM labs.axel_access WHERE subject=$1 FOR UPDATE',[b.id]));
  need((before?.version||0)===b.version,409,'Access changed. Reopen this account before saving.');
  await q("INSERT INTO labs.axel_access(subject,rules) VALUES($1,$2) ON CONFLICT(subject) DO UPDATE SET rules=excluded.rules,version=labs.axel_access.version+1,updated_at=now(),screen_hash=CASE WHEN $3 OR (excluded.rules->>'computer') IS DISTINCT FROM 'grant' THEN NULL ELSE labs.axel_access.screen_hash END",[b.id,JSON.stringify(b.rules),b.release]);
  await audit(q,a.id,'access.set','axel',b.id,{before:before?.rules||{},after:b.rules,release:b.release});
  return {ok:true};
 });
}
// One UTC-month cap for every AXEL request, including local previews. The
// same transaction lock serializes reservations and policy changes.
async function globalBudget(q,cost){
 const policy=first(await q("SELECT global_micros,ai_enabled FROM labs.policies WHERE product='axel'"));
 need(policy?.ai_enabled,429,'AI is paused');
 const spent=Number(first(await q(`SELECT
 (SELECT COALESCE(sum(COALESCE(actual,reserved)),0) FROM labs.global_usage_holds WHERE month=date_trunc('month',now() AT TIME ZONE 'UTC')::date)
 +(SELECT COALESCE(sum(COALESCE(h.actual,h.reserved)),0) FROM labs.usage_holds h JOIN labs.memberships m ON m.id=h.membership WHERE m.product='axel' AND h.pool_month=date_trunc('month',now() AT TIME ZONE 'UTC')::date AND NOT EXISTS(SELECT 1 FROM labs.global_usage_holds g WHERE g.id=h.id)) AS spent`)).spent);
 need(Number.isSafeInteger(cost)&&cost>0&&cost<=3000000,400,'Invalid reservation');
 need(spent+cost<=Number(policy.global_micros),429,'Monthly AI spending cap reached');
}
const validActual=b=>uuid(b.hold)&&Number.isSafeInteger(b.actual)&&b.actual>=0&&b.actual<=100000000;
async function service(b){
 if(b.op==='rate'){
  const limits={entry:[180,60],open:[10,900],resume:[20,900],ai:[30,60],vision:[35,600],analyze:[12,600],devices:[90,60],weather:[30,60],scores:[30,60],alerts:[30,60],schedule:[24,60],computer:[30,60],usage:[60,60],other:[30,60]};
  const rule=Object.hasOwn(limits,b.action)&&limits[b.action];need(rule&&typeof b.key==='string'&&/^[a-f0-9]{64}$/.test(b.key));
  await rate('axel:'+b.action+':'+b.key,...rule);
  await rate('axel-global:'+b.action,b.action==='ai'?300:1000,60);
  return {ok:true};
 }
 if(b.op==='global.reserve'||b.op==='global.settle'){
  return db.tx(async q=>{
   await q("SELECT pg_advisory_xact_lock(hashtext('labs-budget-axel'))");
   if(b.op==='global.settle'){
    need(validActual(b));const r=await q("UPDATE labs.global_usage_holds SET actual=$2 WHERE id=$1 AND actual IS NULL AND NOT EXISTS(SELECT 1 FROM labs.usage_holds h WHERE h.id=$1)",[b.hold,b.actual]);
    need(r.rowCount===1,409,'Unknown or settled reservation');return {ok:true};
   }
   await globalBudget(q,b.cost);
   const hold=first(await q("INSERT INTO labs.global_usage_holds(month,reserved) VALUES(date_trunc('month',now() AT TIME ZONE 'UTC')::date,$1) RETURNING id",[b.cost]));
   return {hold:hold.id};
  });
 }

 if(b.op==='preview.access')return {rules:(await readAccess('preview')).rules};
 if(b.op==='computer.claim'){
  need((uuid(b.membership)||b.membership==='preview')&&typeof b.hash==='string'&&/^[a-f0-9]{64}$/.test(b.hash));
  const r=await db.query(`UPDATE labs.axel_access x SET screen_hash=$2,version=version+CASE WHEN screen_hash IS NULL THEN 1 ELSE 0 END WHERE subject=$1 AND rules->>'computer'='grant' AND (screen_hash IS NULL OR screen_hash=$2)
   AND ($1='preview' OR EXISTS(SELECT 1 FROM labs.memberships m JOIN labs.accounts a ON a.id=m.account JOIN labs.products p ON p.slug=m.product WHERE m.id::text=x.subject AND p.slug='axel' AND p.enabled AND NOT m.revoked AND NOT a.disabled AND a.email_verified_at IS NOT NULL AND now()>=m.starts_at AND now()<m.ends_at))`,[b.membership,b.hash]);
  return {allowed:!!r.rowCount};
 }
 // Access only by AXEL server credential. Never return a roster or customer emails.
 if(b.op==='resolve'){
  need((b.digest&&/^[a-f0-9]{64}$/.test(b.digest))||(b.tag&&/^[a-f0-9]{64}$/.test(b.tag)));
  const r=first(await db.query(`SELECT m.id::text,m.access_hash,m.plan,m.trial,extract(epoch from m.starts_at)*1000 AS start,extract(epoch from m.ends_at)*1000 AS "end" FROM labs.memberships m JOIN labs.accounts a ON a.id=m.account JOIN labs.products p ON p.slug=m.product WHERE m.product='axel' AND p.enabled AND a.email_verified_at IS NOT NULL AND NOT a.disabled AND NOT m.revoked AND now()>=m.starts_at AND now()<m.ends_at AND (m.access_hash=$1 OR encode(sha256(convert_to(m.id::text,'UTF8')),'hex')=$2)`,[b.digest||'',b.tag||'']));
  return {member:r?{rules:(await readAccess(r.id)).rules,id:r.id,codeHash:r.access_hash,plan:r.plan,trial:r.trial,start:Math.floor(Number(r.start)),end:Math.floor(Number(r.end)),central:true}:null};
 }
 need(uuid(b.membership));
 return db.tx(async q=>{
  await q("SELECT pg_advisory_xact_lock(hashtext('labs-budget-axel'))");
  const p=first(await q(`SELECT m.*,p.pro_micros,p.extra_micros,p.trial_micros,p.pool_micros,p.ai_enabled,pr.enabled,a.disabled FROM labs.memberships m JOIN labs.policies p ON p.product=m.product JOIN labs.products pr ON pr.slug=m.product JOIN labs.accounts a ON a.id=m.account WHERE m.id=$1 AND m.product='axel' FOR UPDATE OF m`,[b.membership]));
  need(p,403,'Account unavailable');
  if(b.op==='settle'){
   need(uuid(b.hold)&&Number.isSafeInteger(b.actual)&&b.actual>=0&&b.actual<=100000000);
   const updated=await q('UPDATE labs.usage_holds SET actual=$3 WHERE id=$1 AND membership=$2 AND actual IS NULL',[b.hold,p.id,b.actual]);need(updated.rowCount===1,409,'Unknown or settled reservation');await q('UPDATE labs.global_usage_holds SET actual=$2 WHERE id=$1 AND actual IS NULL',[b.hold,b.actual]);return {ok:true};
  }
  need(p.enabled&&!p.disabled&&!p.revoked&&new Date(p.starts_at)<=new Date()&&new Date(p.ends_at)>new Date(),403,'Access period ended');
  const limit=p.trial?p.trial_micros:p.plan==='extra'?p.extra_micros:p.pro_micros;
  const spent=Number(first(await q('SELECT COALESCE(sum(COALESCE(actual,reserved)),0) AS spent FROM labs.usage_holds WHERE membership=$1 AND period_start=$2',[p.id,p.starts_at])).spent);
  const pool=Number(first(await q(`SELECT COALESCE(sum(COALESCE(h.actual,h.reserved)),0) AS spent FROM labs.usage_holds h JOIN labs.memberships m ON m.id=h.membership WHERE m.product='axel' AND m.trial AND h.pool_month=date_trunc('month',now() AT TIME ZONE 'UTC')::date`)).spent);
  if(b.op==='summary')return {plan:p.plan,trial:p.trial,ends:+new Date(p.ends_at),remaining:limit?Math.max(0,Math.floor(100*(limit-spent)/limit)):0,poolFull:p.trial&&pool>=p.pool_micros};
  need(b.op==='reserve'&&Number.isSafeInteger(b.cost)&&b.cost>0&&b.cost<=3000000);
  need(p.ai_enabled&&spent+b.cost<=limit&&(!p.trial||pool+b.cost<=p.pool_micros),429,'AI allowance reached. Direct controls still work.');
  await globalBudget(q,b.cost);
  const hold=first(await q("INSERT INTO labs.usage_holds(membership,period_start,pool_month,reserved) VALUES($1,$2,date_trunc('month',now() AT TIME ZONE 'UTC')::date,$3) RETURNING id",[p.id,p.starts_at,b.cost]));
  await q("INSERT INTO labs.global_usage_holds(id,month,reserved) VALUES($1,date_trunc('month',now() AT TIME ZONE 'UTC')::date,$2)",[hold.id,b.cost]);
  return {hold:hold.id};
 });
}
async function admin(a,b){
 need(['owner','admin','support'].includes(a.role),403,'Staff access required');
 const manager=['owner','admin'].includes(a.role);
 if(['access.get','access.set'].includes(b.op))return featureAdmin(a,b);
 if(b.op==='overview'){
  need(manager,403,'Administrator access required');
  const products=(await db.query(`SELECT p.*,pol.pro_cents,pol.extra_cents,pol.display_cents,pol.pro_micros,pol.extra_micros,pol.trial_micros,pol.pool_micros,pol.global_micros,pol.trial_days,pol.trials_open,pol.ai_enabled,
  (SELECT count(*) FROM labs.memberships m WHERE m.product=p.slug AND NOT m.revoked AND m.ends_at>now()) AS active_memberships,
  (SELECT count(*) FROM labs.memberships m WHERE m.product=p.slug AND m.trial AND NOT m.revoked AND m.ends_at>now()) AS active_trials,
  (SELECT COALESCE(sum(COALESCE(h.actual,h.reserved)),0) FROM labs.usage_holds h JOIN labs.memberships m ON h.membership=m.id WHERE m.product=p.slug AND h.pool_month=date_trunc('month',now() AT TIME ZONE 'UTC')::date) + CASE WHEN p.slug='axel' THEN (SELECT COALESCE(sum(COALESCE(g.actual,g.reserved)),0) FROM labs.global_usage_holds g WHERE g.month=date_trunc('month',now() AT TIME ZONE 'UTC')::date AND NOT EXISTS(SELECT 1 FROM labs.usage_holds h WHERE h.id=g.id)) ELSE 0 END AS ai_micros,
  (SELECT count(*) FROM labs.displays d JOIN labs.memberships m ON m.id=d.membership WHERE m.product=p.slug AND d.paired_at IS NOT NULL AND d.revoked_at IS NULL) AS displays
  FROM labs.products p JOIN labs.policies pol ON pol.product=p.slug ORDER BY p.slug`)).rows;
  return {products,billingMode:'test-only',stripeConfigured:billing.configured(),verifiedRevenue:null,legacyPreviewUsageIncluded:false};
 }
 if(b.op==='tickets')return {tickets:(await db.query('SELECT id,product,subject,body,status,created_at FROM labs.tickets ORDER BY created_at DESC LIMIT 100')).rows};
 if(b.op==='ticket.resolve'){
  need(uuid(b.id));return db.tx(async q=>{const row=first(await q("UPDATE labs.tickets SET status='resolved' WHERE id=$1 RETURNING product",[b.id]));need(row,404,'Ticket not found');await audit(q,a.id,b.op,row.product,b.id);return {ok:true};});
 }
 need(manager,403,'Administrator access required');
 if(b.op==='invite')return invite(a,b);
 if(b.op==='team'){
  need(a.role==='owner',403,'Owner access required');
  return {team:(await db.query("SELECT id,email,role,disabled,email_verified_at,created_at FROM labs.accounts WHERE role<>'customer' ORDER BY created_at")).rows};
 }
 if(b.op==='staff.invite'){
  const mail=sec.email(b.email);need(a.role==='owner'&&mail&&['admin','support'].includes(b.role),403,'Owner access required');
  const raw=sec.token();return db.tx(async q=>{
   const r=first(await q('INSERT INTO labs.accounts(email,role) VALUES($1,$2) ON CONFLICT(email) DO NOTHING RETURNING id',[mail,b.role]));
   need(r,409,'An account already exists for this email');
   await q("INSERT INTO labs.tokens(digest,account,purpose,expires_at) VALUES($1,$2,'invite',now()+interval '24 hours')",[sec.hash(raw),r.id]);
   await audit(q,a.id,b.op,null,r.id,{role:b.role});return {invitation:raw};
  });
 }
 if(b.op==='staff.disable'){
  need(a.role==='owner'&&uuid(b.id),403,'Owner access required');
  return db.tx(async q=>{
   const r=await q("UPDATE labs.accounts SET disabled=true WHERE id=$1 AND role IN ('admin','support') AND NOT disabled",[b.id]);
   need(r.rowCount===1,404,'Staff account not found');
   await q('UPDATE labs.tokens SET consumed_at=now() WHERE account=$1 AND consumed_at IS NULL',[b.id]);
   await audit(q,a.id,b.op,null,b.id);return {ok:true};
  });
 }
 if(b.op==='displays')return {displays:(await db.query(`SELECT d.id,d.label,d.mode,d.paired_at,d.revoked_at,d.pair_expires,m.product,a.email FROM labs.displays d JOIN labs.memberships m ON m.id=d.membership JOIN labs.accounts a ON a.id=m.account ORDER BY d.created_at DESC LIMIT 100`)).rows};
 if(b.op==='display.revoke'){
  need(uuid(b.id));return db.tx(async q=>{const d=first(await q('UPDATE labs.displays SET revoked_at=now(),pair_hash=NULL,device_hash=NULL WHERE id=$1 AND revoked_at IS NULL RETURNING membership',[b.id]));need(d,404,'Unknown or revoked display');const m=first(await q('SELECT product FROM labs.memberships WHERE id=$1',[d.membership]));await audit(q,a.id,b.op,m.product,b.id);return {ok:true};});
 }
 if(b.op==='usage'){
  const combined=`WITH metered AS (SELECT m.product,m.trial,h.created_at,h.pool_month AS month,h.actual,h.reserved FROM labs.usage_holds h JOIN labs.memberships m ON m.id=h.membership UNION ALL SELECT 'axel',false,g.created_at,g.month,g.actual,g.reserved FROM labs.global_usage_holds g WHERE NOT EXISTS(SELECT 1 FROM labs.usage_holds h WHERE h.id=g.id))`;
  return {daily:(await db.query(combined+` SELECT date_trunc('day',created_at AT TIME ZONE 'UTC')::date::text AS day,product,sum(COALESCE(actual,reserved))::bigint AS micros,count(*) AS requests,count(*) FILTER (WHERE actual IS NULL) AS held FROM metered WHERE created_at>=now()-interval '30 days' GROUP BY 1,2 ORDER BY 1,2`)).rows,
  current:(await db.query(combined+` SELECT product,COALESCE(sum(COALESCE(actual,reserved)) FILTER(WHERE trial),0) AS trial_micros,COALESCE(sum(COALESCE(actual,reserved)),0) AS total_micros,count(*) AS requests FROM metered WHERE month=date_trunc('month',now() AT TIME ZONE 'UTC')::date GROUP BY product`)).rows};
 }
 if(b.op==='product.add'){
  need(a.role==='owner'&&slug(b.product)&&str(b.name,60),403,'Owner access required');
  return db.tx(async q=>{const r=await q('INSERT INTO labs.products(slug,name) VALUES($1,$2) ON CONFLICT DO NOTHING',[b.product,b.name.trim()]);need(r.rowCount===1,409,'Product already exists');await q('INSERT INTO labs.policies(product,pro_cents,extra_cents,display_cents,pro_micros,extra_micros,trial_micros,pool_micros,trial_days,ai_enabled) VALUES($1,0,0,0,0,0,0,0,7,false)',[b.product]);await audit(q,a.id,b.op,b.product,null);return {ok:true};});
 }
 if(b.op==='product.enabled'){
  need(a.role==='owner'&&slug(b.product)&&typeof b.enabled==='boolean',403,'Owner access required');
  need(b.product==='axel'||!b.enabled,400,'Integrate the product before enabling access');
  return db.tx(async q=>{const r=await q('UPDATE labs.products SET enabled=$2 WHERE slug=$1',[b.product,b.enabled]);need(r.rowCount===1,404,'Unknown product');await audit(q,a.id,b.op,b.product,null,{enabled:b.enabled});return {ok:true};});
 }
 if(b.op==='customers')return {customers:(await db.query('SELECT a.id,a.email,a.disabled,a.email_verified_at,a.created_at,m.id AS membership,m.product,m.plan,m.trial,m.ends_at,m.revoked FROM labs.accounts a LEFT JOIN labs.memberships m ON m.account=a.id WHERE a.role=\'customer\' ORDER BY a.created_at DESC')).rows};
 if(b.op==='audit')return {events:(await db.query('SELECT * FROM labs.audit ORDER BY id DESC LIMIT 100')).rows};
 if(b.op==='billing')return {mode:'test',subscriptions:(await db.query('SELECT * FROM labs.billing_test ORDER BY updated_at DESC LIMIT 100')).rows};
 if(b.op==='policy'){
  need(a.role==='owner'&&slug(b.product),403,'Owner access required');
  const fields={pro_micros:1500000,extra_micros:3000000,trial_micros:250000,pool_micros:10000000,global_micros:1000000000,trial_days:7};
  const values=Object.entries(b.values||{});need(values.length>0&&values.every(([k,v])=>Object.hasOwn(fields,k)&&Number.isSafeInteger(v)&&v>=(k==='trial_days'?1:0)&&v<=fields[k]||k==='ai_enabled'&&typeof v==='boolean'));
  return db.tx(async q=>{await q("SELECT pg_advisory_xact_lock(hashtext('labs-budget-axel'))");const update=await q('UPDATE labs.policies SET '+values.map(([k],i)=>k+'=$'+(i+2)).join(',')+' WHERE product=$1',[b.product,...values.map(x=>x[1])]);need(update.rowCount===1,404,'Unknown product');await audit(q,a.id,b.op,b.product,null,Object.fromEntries(values));return {ok:true};});
 }
 if(b.op==='revoke'){
  need(uuid(b.id));return db.tx(async q=>{const row=first(await q('UPDATE labs.memberships SET revoked=true WHERE id=$1 RETURNING product',[b.id]));need(row,404,'Not found');await audit(q,a.id,b.op,row.product,b.id);return {ok:true};});
 }
 if(b.op==='reset'){
  need(uuid(b.id));const raw=sec.token();return db.tx(async q=>{const row=first(await q("SELECT id FROM labs.accounts WHERE id=$1 AND role='customer' AND email_verified_at IS NOT NULL AND NOT disabled FOR UPDATE",[b.id]));need(row,404,'Not found');await q("UPDATE labs.tokens SET consumed_at=now() WHERE account=$1 AND purpose='reset' AND consumed_at IS NULL",[b.id]);await q("INSERT INTO labs.tokens(digest,account,purpose,expires_at) VALUES($1,$2,'reset',now()+interval '30 minutes')",[sec.hash(raw),b.id]);await audit(q,a.id,b.op,null,b.id);return {resetToken:raw};});
 }
 if(b.op==='test.checkout'){
  need(uuid(b.id));need(billing.configured(),503,'Sandbox billing not configured');
  const m=first(await db.query('SELECT m.id,m.plan,m.product,p.pro_cents,p.extra_cents FROM labs.memberships m JOIN labs.policies p ON p.product=m.product WHERE m.id=$1',[b.id]));need(m,404,'Unknown membership');
  const r=await billing.checkout({membership:m.id,plan:m.plan,cents:m.plan==='extra'?m.extra_cents:m.pro_cents,product:m.product});await audit(db.query,a.id,b.op,m.product,m.id,{session:r.id});return r;
 }
 throw new Http(400,'Unknown admin operation');
}
async function customer(a,b){
 need(a.role==='customer',403,'Customer role required');need(uuid(b.membership));
 const m=first(await db.query('SELECT id,product FROM labs.memberships WHERE id=$1 AND account=$2 AND NOT revoked AND starts_at<=now() AND ends_at>now()',[b.membership,a.id]));need(m,404,'Membership unavailable');
 if(b.op==='ticket'){await rate('ticket:'+a.id,10,3600);need(str(b.subject,120)&&str(b.body,3000));const row=first(await db.query('INSERT INTO labs.tickets(product,account,subject,body) VALUES($1,$2,$3,$4) RETURNING id',[m.product,a.id,b.subject,b.body]));return row;}
 if(b.op==='display.pair'){
  // Pairing can be exercised by invitees during development; no paid display claim is made.
  need(str(b.label,60)&&['desktop','projection','wall','tv'].includes(b.mode));const code=sec.token();
  return db.tx(async q=>{await q('SELECT id FROM labs.memberships WHERE id=$1 FOR UPDATE',[m.id]);const n=first(await q('SELECT count(*) AS n FROM labs.displays WHERE membership=$1 AND revoked_at IS NULL AND (paired_at IS NOT NULL OR pair_expires>now())',[m.id]));need(Number(n.n)<5,429,'Preview display limit reached');
   const d=first(await q("INSERT INTO labs.displays(membership,label,mode,pair_hash,pair_expires) VALUES($1,$2,$3,$4,now()+interval '5 minutes') RETURNING id",[m.id,b.label,b.mode,sec.hash(code)]));await audit(q,a.id,b.op,m.product,d.id);return {id:d.id,pairingCode:code,preview:true};});
 }
 if(b.op==='display.revoke'){
  need(uuid(b.id));return db.tx(async q=>{const d=await q('UPDATE labs.displays SET revoked_at=now(),pair_hash=NULL,device_hash=NULL WHERE id=$1 AND membership=$2 AND revoked_at IS NULL',[b.id,m.id]);need(d.rowCount===1,404,'Unknown screen');await audit(q,a.id,b.op,m.product,b.id);return {ok:true};});
 }
 throw new Http(400,'Unknown customer operation');
}
async function pair(req,b){
 await rate('pair:'+String(req.headers['x-real-ip']||'unknown').slice(0,64),20);
 const digest=hashToken(b.code);need(digest!=='invalid');const raw=sec.token();
 const d=first(await db.query("UPDATE labs.displays SET pair_hash=NULL,device_hash=$2,paired_at=now() WHERE pair_hash=$1 AND pair_expires>now() AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM labs.memberships m JOIN labs.accounts a ON a.id=m.account WHERE m.id=labs.displays.membership AND NOT m.revoked AND NOT a.disabled AND m.ends_at>now()) RETURNING id,mode",[digest,sec.hash(raw)]));need(d,403,'Pair code expired or used');return {...d,deviceToken:raw,preview:true};
}
module.exports={Http,need,login,setup,setupStatus,staffAccept,accept,actor,cookie,admin,customer,pair,service,rate,audit};
