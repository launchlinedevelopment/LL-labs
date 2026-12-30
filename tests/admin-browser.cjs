'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
 const chromium=require('playwright-core').chromium;
 const driver=(await import('@sparticuz/chromium')).default;
 driver.setGraphicsMode=false;
 const browser=await chromium.launch({executablePath:await driver.executablePath(),args:driver.args,headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
  page.setDefaultTimeout(4000);let session=false,issues=[],calls=[];
  const product={slug:'axel',name:'AXEL',enabled:false,pro_cents:1000,extra_cents:1500,display_cents:500,pro_micros:1500000,extra_micros:3000000,trial_micros:250000,pool_micros:10000000,trial_days:7,trials_open:false,ai_enabled:true,active_memberships:'0',active_trials:'0',ai_micros:'0',displays:'0'};
  page.on('pageerror',e=>issues.push(e.message));
  await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.pathname==='/admin')return route.fulfill({path:'admin/index.html',contentType:'text/html'});
   if(url.pathname==='/admin/admin.css')return route.fulfill({path:'admin/admin.css',contentType:'text/css'});
   if(url.pathname==='/admin/admin.js')return route.fulfill({path:'admin/admin.js',contentType:'text/javascript'});
   if(url.pathname==='/mark.svg')return route.fulfill({path:'mark.svg',contentType:'image/svg+xml'});
   if(url.pathname!=='/api/labs')return route.abort();
   const b=req.postDataJSON();calls.push(b);
   if(b.op==='me')return session?route.fulfill({json:{email:'fixture@example.invalid',role:'owner'}}):route.fulfill({status:401,json:{error:'Sign in required'}});
   if(b.op==='setup.status')return route.fulfill({json:{available:true}});
   if(b.op==='login'||b.op==='setup'){session=true;return route.fulfill({json:{role:'owner'}})}
   if(b.op==='logout'){session=false;return route.fulfill({json:{ok:true}})}
   if(b.op==='overview')return route.fulfill({json:{products:[product],stripeConfigured:false,verifiedRevenue:null}});
   if(b.op==='usage')return route.fulfill({json:{daily:[],current:[]}});
   if(b.op==='customers')return route.fulfill({json:{customers:[{id:'a',membership:'m',email:'person@example.invalid',product:'axel',plan:'pro',ends_at:'2030-02-01',email_verified_at:'2026-01-01'}]}});
   if(b.op==='billing')return route.fulfill({json:{subscriptions:[]}});
   if(b.op==='displays')return route.fulfill({json:{displays:[]}});
   if(b.op==='tickets')return route.fulfill({json:{tickets:[]}});
   if(b.op==='team')return route.fulfill({json:{team:[{id:'owner',email:'fixture@example.invalid',role:'owner',email_verified_at:new Date().toISOString()}]}});
   if(b.op==='audit')return route.fulfill({json:{events:[]}});
   if(b.op==='access.get')return route.fulfill({json:{rules:{vision:'deny'},bound:true,version:3}});if(b.op==='policy'){Object.assign(product,b.values);return route.fulfill({json:{ok:true}})}
   if(b.op==='invite')return route.fulfill({json:{invitation:'fixture-token',accessCode:'fixture-access'}});
   return route.fulfill({json:{ok:true}});
  });
  await page.goto('https://labs.launchlinedevelopment.com/admin');
  await page.waitForSelector('#enroll:visible');
  assert(!await page.isVisible('#app'));
  await page.click('#enroll');
  assert.equal(await page.locator('#totpKey').count(),0);
  await page.fill('#setupEmail','fixture@example.invalid');await page.fill('#setupCode','fixture');
  await page.fill('#setupPassword','fixture-password');
  await page.click('#setupForm button[type=submit]');await page.waitForSelector('main h1');
  assert.equal(await page.textContent('main h1'),'Overview');
  assert(!await page.isVisible('#gate'));
  assert.equal(await page.inputValue('#setupCode'),'');
  assert((await page.textContent('#content')).includes('Live billing not connected'));
  async function layout(name,width,height){
   await page.setViewportSize({width,height});
   const over=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
   assert(over<=1,'Horizontal overflow '+name+' '+width+' '+over);
  }
  for(const width of [320,390,810,1440]){await layout('Overview',width,900)}
  for(const pageName of ['products','customers','billing','usage','displays','tickets','audit','team','settings']){
   await page.click('[data-page='+pageName+']');await page.waitForSelector('main h1');await layout(pageName,1440,900);await layout(pageName,390,844);await page.setViewportSize({width:1440,height:900});
  }
  await page.click('[data-page=customers]');
  await page.fill('#tableSearch','missing');await page.waitForSelector('#noResults');
  await page.fill('#tableSearch','person');await page.selectOption('#memberFilter','Paused');
  await page.click('[data-action="access:m"]');await page.selectOption('[name=computer]','grant');
  await layout('access',390,844);
  assert((await page.textContent('#accessSummary')).includes('1 comped · 1 blocked'));
  await page.click('#actionForm [type=submit]');await page.waitForSelector('dialog:not([open])',{state:'attached'});
  assert(calls.some(b=>b.op==='access.set'&&b.version===3&&b.id==='m'&&b.rules.computer==='grant'&&b.rules.vision==='deny'));
  await page.setViewportSize({width:1440,height:900});
  await page.click('[data-product=axel]');await page.waitForSelector('main h1');
  assert((await page.textContent('main')).includes('$15.00/mo'));
  await page.click('[data-action=editBudget]');await page.fill('input[name=extra_micros]','2.50');await page.click('#actionForm button[type=submit]');await page.waitForSelector('dialog:not([open])',{state:'attached'});await page.waitForSelector('main h1');
  assert(calls.some(b=>b.op==='policy'&&b.values.extra_micros===2500000));
  await page.click('[data-action=invite]');await page.fill('input[name=email]','fixture@example.invalid');await page.click('#actionForm button[type=submit]');await page.waitForSelector('#modalBody .secret');
  assert((await page.textContent('#modalBody')).includes('fixture-token'));
  await page.click('[data-done]');await page.waitForSelector('main h1');
  await page.click('#signOut');await page.waitForSelector('#loginForm:visible');assert(!await page.isVisible('#app'));assert(!(await page.textContent('#content')).includes('fixture-token'));
  assert(!calls.some(b=>b.otp||b.totpHex));
  assert.deepEqual(issues,[]);
  console.log('Admin Center browser QA passed: owner enrollment, overview, every section, responsive 320–1440px, budget save, invite copy handling, logout and no JavaScript errors.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e.stack);process.exitCode=1});
