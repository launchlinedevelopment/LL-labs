'use strict';
const s=require('../backend/service.cjs'),sec=require('../backend/security.cjs'),db=require('../backend/db.cjs');
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');
 if(req.method!=='POST')return res.status(405).json({error:'POST required'});
 if(!req.headers['content-type']?.startsWith('application/json'))return res.status(415).json({error:'JSON required'});
 const b=req.body;
 if(!b||typeof b!=='object'||Array.isArray(b)||JSON.stringify(b).length>16000)return res.status(400).json({error:'Invalid request'});
 try{
  if(b.scope==='axel'){
   s.need(process.env.LABS_AXEL_SERVICE_KEY?.length>=64&&sec.safe(req.headers.authorization,'Bearer '+process.env.LABS_AXEL_SERVICE_KEY),403,'Service authentication required');
   return res.json(await s.service(b));
  }
  s.need(req.headers.origin==='https://labs.launchlinedevelopment.com',403,'Invalid origin');
  if(b.scope==='auth'){
   if(b.op==='setup.status')return res.json(await s.setupStatus());
   if(b.op==='setup')return res.json(await s.setup(req,res,b));
   if(b.op==='staff.accept')return res.json(await s.staffAccept(req,res,b));
   if(b.op==='login')return res.json(await s.login(req,res,b));
   if(b.op==='accept')return res.json(await s.accept(req,b));
   if(b.op==='logout'){
    const raw=(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith('__Host-labs_session='))?.slice('__Host-labs_session='.length);
    if(raw)await db.query("UPDATE labs.tokens SET consumed_at=now() WHERE digest=$1 AND purpose='session'",[sec.hash(raw)]);
    s.cookie(res,'');return res.json({ok:true});
   }
   if(b.op==='me')return res.json(await s.actor(req));
  }
  if(b.scope==='pair')return res.json(await s.pair(req,b));
  const a=await s.actor(req);
  await s.rate('actor:'+a.id,120,60);
  if(b.scope==='admin')return res.json(await s.admin(a,b));
  if(b.scope==='customer')return res.json(await s.customer(a,b));
  return res.status(400).json({error:'Unknown operation'});
 }catch(e){if(e instanceof s.Http)return res.status(e.status).json({error:e.message});console.error('Labs backend error',e.code||e.name);return res.status(503).json({error:'Labs service unavailable'});}
};
