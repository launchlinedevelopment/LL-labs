'use strict';
const {createHmac}=require('node:crypto'),{safe}=require('./security.cjs');
function configured(){return /^sk_test_[A-Za-z0-9_]+$/.test(process.env.LABS_STRIPE_TEST_KEY||'');}
async function checkout({membership,plan,cents,product}){
 if(!configured())throw Error('Stripe sandbox is not configured');
 if(!['pro','extra'].includes(plan)||!Number.isSafeInteger(cents)||cents<1)throw Error('Invalid price');
 const form=new URLSearchParams({mode:'subscription',success_url:'https://labs.launchlinedevelopment.com/axel?test=success',cancel_url:'https://labs.launchlinedevelopment.com/axel?test=cancel',
 'line_items[0][price_data][currency]':'usd','line_items[0][price_data][unit_amount]':String(cents),'line_items[0][price_data][recurring][interval]':'month',
 'line_items[0][price_data][product_data][name]':product+' '+plan+' (sandbox)','line_items[0][quantity]':'1',
 'subscription_data[metadata][labs_membership]':membership,'metadata[labs_membership]':membership});
 const r=await fetch('https://api.stripe.com/v1/checkout/sessions',{method:'POST',headers:{Authorization:'Bearer '+process.env.LABS_STRIPE_TEST_KEY,'Content-Type':'application/x-www-form-urlencoded'},body:form,signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('Sandbox checkout unavailable');
 const result=await r.json();if(result.livemode!==false||!result.url?.startsWith('https://checkout.stripe.com/'))throw Error('Invalid sandbox reply');
 return {id:result.id,url:result.url};
}
function event(raw,signature,secret,now=Date.now()){
 if(!secret?.startsWith('whsec_')||typeof signature!=='string')throw Error('Missing webhook signature');
 const fields=signature.split(',').map(x=>x.split('=')),ts=fields.find(x=>x[0]==='t')?.[1];
 if(!/^\d{10,13}$/.test(ts||'')||Math.abs(now/1000-Number(ts))>300)throw Error('Expired signature');
 const expected=createHmac('sha256',secret).update(ts+'.').update(raw).digest('hex');
 if(!fields.some(x=>x[0]==='v1'&&safe(expected,x[1])))throw Error('Invalid signature');
 const e=JSON.parse(raw);if(e.livemode!==false||typeof e.id!=='string')throw Error('Live event rejected');
 return e;
}
module.exports={configured,checkout,event};
