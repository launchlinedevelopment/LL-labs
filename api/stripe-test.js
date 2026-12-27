'use strict';
const billing=require('../backend/billing.cjs'),db=require('../backend/db.cjs');
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST')return res.status(405).end();
 if(!billing.configured()||!process.env.LABS_STRIPE_TEST_WEBHOOK)return res.status(503).end();
 try{
  let chunks=[],size=0;for await(const chunk of req){size+=chunk.length;if(size>1024*1024)return res.status(413).end();chunks.push(chunk);}
  const e=billing.event(Buffer.concat(chunks),req.headers['stripe-signature'],process.env.LABS_STRIPE_TEST_WEBHOOK);
  await db.tx(async q=>{
   const added=await q('INSERT INTO labs.stripe_events(id) VALUES($1) ON CONFLICT DO NOTHING',[e.id]);if(!added.rowCount)return;
   if(!['customer.subscription.created','customer.subscription.updated','customer.subscription.deleted'].includes(e.type))return;
   const sub=e.data.object,id=sub.metadata?.labs_membership;
   if(!/^[0-9a-f-]{36}$/i.test(id||'')||sub.livemode!==false||!['active','trialing','past_due','canceled','unpaid','incomplete','incomplete_expired','paused'].includes(sub.status))return;
   const amount=sub.items?.data?.reduce((sum,i)=>sum+(i.price?.unit_amount||0)*(i.quantity||0),0);
   if(!Number.isSafeInteger(amount)||amount<0||amount>10000000)return;
   await q(`INSERT INTO labs.billing_test(id,membership,status,amount_cents,updated_at) SELECT $1,id,$3,$4,to_timestamp($5) FROM labs.memberships WHERE id=$2 ON CONFLICT(id) DO UPDATE SET status=excluded.status,amount_cents=excluded.amount_cents,updated_at=excluded.updated_at WHERE labs.billing_test.updated_at<=excluded.updated_at AND labs.billing_test.membership=excluded.membership`,[sub.id,id,sub.status,amount,e.created]);
  });
  return res.status(200).json({received:true});
 }catch(e){return res.status(400).json({error:'Webhook could not be processed'});}
};
module.exports.config={api:{bodyParser:false}};
