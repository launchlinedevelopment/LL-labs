'use strict';
const $=s=>document.querySelector(s),esc=x=>String(x??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
const money=(x,unit=100)=>Number.isFinite(Number(x))?'$'+(Number(x)/unit).toFixed(2):'—';
const date=x=>x?new Date(x).toLocaleString(undefined,{month:'short',day:'numeric',year:'numeric'}):'—';
const clock=x=>x?new Date(x).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'—';
const count=x=>Number(x||0).toLocaleString();
const icons={overview:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',products:'<path d="M12 3 3 8l9 5 9-5-9-5ZM3 8v8l9 5 9-5V8M12 13v8"/>',customers:'<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M20 21v-2a4 4 0 0 0-3-4"/><circle cx="10" cy="7" r="4"/><path d="M17 3a4 4 0 0 1 0 8"/>',billing:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/>',usage:'<path d="M3 3v18h18M7 15l4-5 4 3 5-7"/>',displays:'<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/>',tickets:'<path d="M3 13v-2a9 9 0 0 1 18 0v2m-18 0v3a2 2 0 0 0 2 2h2v-7H5a2 2 0 0 0-2 2Zm18 0v3a2 2 0 0 1-2 2h-2v-7h2a2 2 0 0 1 2 2ZM17 18v1a2 2 0 0 1-2 2h-3"/>',audit:'<path d="M5 4h14v17H5zM9 9h6m-6 4h6m-6 4h4"/>',settings:'<circle cx="12" cy="12" r="3"/><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.2 2.2m8.4 8.4 2.2 2.2m0-12.8-2.2 2.2m-8.4 8.4-2.2 2.2"/>',lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3m-4 4v3"/>',plus:'<path d="M12 5v14M5 12h14"/>'};
const icon=n=>'<svg viewBox="0 0 24 24" class="btn-icon" aria-hidden="true">'+(icons[n]||icons.products)+'</svg>';
const nav=[['overview','Overview'],['products','Products'],['customers','Customers'],['billing','Subscriptions'],['usage','AI & costs'],['displays','Displays'],['tickets','Support'],['audit','Audit log'],['team','Team & permissions'],['settings','Settings']];
let actor=null,overview=null,current='overview',productFilter='',version=0,enrollmentMode='setup',toastTimer,modalWork=false;
let cache={};
// An enrollment link carries the token only in its fragment, never in the HTTP request.
let setupLinkCode=new URLSearchParams(location.hash.slice(1)).get('enroll');
if(setupLinkCode&&/^[a-f0-9]{64}$/.test(setupLinkCode)){history.replaceState(null,'',location.pathname+location.search)}else{setupLinkCode=null}

const app=$('#app'),content=$('#content'),dialog=$('#dialog');
async function request(scope,op,body={}){
 const r=await fetch('/api/labs',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',cache:'no-store',body:JSON.stringify({scope,op,...body})});
 let data;try{data=await r.json()}catch{throw Error('The server did not return a usable response.')}
 if(!r.ok){const e=Error(data.error||'Request failed');e.status=r.status;throw e;}return data;
}
const admin=(op,b)=>request('admin',op,b);
function busyForm(form,on){for(const el of form.elements)el.disabled=on;}
function toast(text,bad=false){const el=$('#toast');el.textContent=text;el.className='toast'+(bad?' error':'');el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,3800);}
function roleAllowed(){return actor&&['owner','admin','support'].includes(actor.role)}
function owner(){return actor?.role==='owner'}
function manager(){return actor&&['owner','admin'].includes(actor.role)}
function clearSensitive(){for(const p of ['#password','#setupCode','#setupPassword'])$(p).value='';}
async function gate(message=''){
 version++;actor=null;overview=null;cache={};app.hidden=true;content.replaceChildren();$('#gate').hidden=false;$('#gateError').textContent=message;
 if(dialog.open)dialog.close();clearSensitive();$('#setupForm').hidden=true;$('#loginForm').hidden=false;$('#backLogin').hidden=true;$('#gateTitle').textContent='Welcome back.';$('#gateDescription').textContent='Sign in to manage your products, customers and infrastructure.';
 $('#enroll').hidden=true;$('#staffEnroll').hidden=false;
 try{const d=await request('auth','setup.status');$('#enroll').hidden=!d.available;if(d.available&&setupLinkCode){enrollMode('setup');$('#setupCode').value=setupLinkCode;$('#setupCode').closest('label').hidden=true;$('#setupEmail').value='launchlinedevelopment@gmail.com';$('#gateDescription').textContent='Your private enrollment link is ready. Create your password to finish setup.';setupLinkCode=null;}else if(setupLinkCode){setupLinkCode=null;$('#gateError').textContent='Owner setup is closed. Sign in with your existing account.';}}catch(e){if(!message)$('#gateError').textContent='Could not check owner enrollment. Refresh to retry.';}
}
async function start(){
 try{actor=await request('auth','me');if(!roleAllowed())return gate('Staff account required.');$('#gate').hidden=true;app.hidden=false;clearSensitive();$('#who').textContent=actor.email;$('#avatar').textContent=actor.email[0].toUpperCase();$('#role').textContent=actor.role[0].toUpperCase()+actor.role.slice(1);
 current=manager()?'overview':'tickets';await loadView();}
 catch(e){await gate(e.status===401?'':e.message)}
}
$('#loginForm').onsubmit=async e=>{
 e.preventDefault();const form=e.currentTarget;const data={email:$('#email').value,password:$('#password').value};busyForm(form,true);$('#gateError').textContent='';
 try{await request('auth','login',data);await start()}catch(e){$('#gateError').textContent=e.message}finally{busyForm(form,false)}
};
function enrollMode(mode){
 enrollmentMode=mode;$('#setupCode').closest('label').hidden=false;
 $('#gateTitle').textContent=mode==='setup'?'Create your owner account':'Accept staff invitation';$('#gateDescription').textContent='Enter your one-time enrollment code and create a password.';$('#enrollSubmit').textContent=mode==='setup'?'Enroll owner':'Enroll staff';$('#staffEnroll').hidden=true;$('#loginForm').hidden=true;$('#setupForm').hidden=false;$('#enroll').hidden=true;$('#backLogin').hidden=false;$('#gateError').textContent='';
}
$('#enroll').onclick=()=>enrollMode('setup');$('#staffEnroll').onclick=()=>enrollMode('staff.accept');
$('#backLogin').onclick=()=>gate();
$('#setupForm').onsubmit=async e=>{
 e.preventDefault();const form=e.currentTarget;const data={email:$('#setupEmail').value,password:$('#setupPassword').value,code:$('#setupCode').value};busyForm(form,true);$('#gateError').textContent='';
 try{await request('auth',enrollmentMode,data);await start()}catch(e){$('#gateError').textContent=e.message}finally{busyForm(form,false)}
};
$('#signOut').onclick=async()=>{try{await request('auth','logout');await gate('Signed out.')}catch(e){toast(e.message,true)}};
function setMenu(open){$('#sidebar').classList.toggle('open',open);$('#menu').setAttribute('aria-expanded',String(open));$('#menu').setAttribute('aria-label',open?'Close menu':'Open menu');}
$('#menu').onclick=()=>setMenu(!$('#sidebar').classList.contains('open'));
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('#sidebar').classList.contains('open')){setMenu(false);$('#menu').focus();}});
$('#refresh').onclick=()=>loadView();
function pick(page,product=''){current=page;productFilter=product;setMenu(false);loadView();}
const button=(label,action,classes='secondary')=>'<button class="'+classes+'" data-action="'+esc(action)+'">'+esc(label)+'</button>';
function pill(t,kind=''){return '<span class="pill '+kind+'"><i class="dot"></i>'+esc(t)+'</span>'}
function pageHead(title,sub,actions=''){return '<div class="page-head"><div><h1>'+esc(title)+'</h1><p>'+esc(sub)+'</p></div><div class="actions">'+actions+'</div></div>'}
function panel(title,sub,body,action=''){return '<section class="panel"><div class="panel-head"><div><h2>'+esc(title)+'</h2>'+(sub?'<p>'+esc(sub)+'</p>':'')+'</div>'+action+'</div>'+body+'</section>'}
function empty(title,sub,key='products'){return '<div class="empty"><span class="empty-icon">'+icon(key)+'</span><h3>'+esc(title)+'</h3><p>'+esc(sub)+'</p></div>'}
function metric(title,value,sub,key,accent=false){return (current==='overview'?'<button data-go="'+key+'"':'<section')+' class="metric'+(accent?' accent':'')+'"><div class="metric-label">'+esc(title)+icon(key)+'</div><div class="metric-value">'+esc(value)+'</div><small>'+esc(sub)+'</small>'+(current==='overview'?'</button>':'</section>')}
function table(headers,rows,emptyMsg,emptySub,key){if(!rows.length)return empty(emptyMsg,emptySub,key);return '<div class="table-wrap"><table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(col=>'<td>'+col+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'}
function status(title,sub,state,kind){return '<div class="status-row"><div><strong>'+esc(title)+'</strong><small>'+esc(sub)+'</small></div>'+pill(state,kind)+'</div>'}
function filtered(list){return productFilter?list.filter(x=>x.product===productFilter):list}
function products(){return overview?.products||[]}
function getProduct(){return products().find(p=>p.slug===productFilter)}
function sidebar(){
 $('#nav').innerHTML=nav.filter(([k])=>(manager()||k==='tickets')&&(k!=='team'||owner())).map(([k,t])=>'<button class="nav-item '+(current===k&&!productFilter?'active':'')+'" data-page="'+k+'">'+icon(k)+esc(t)+'</button>').join('');
 $('#productNav').innerHTML=manager()?products().map(p=>'<button class="nav-item '+(current==='product'&&p.slug===productFilter?'active':'')+'" data-product="'+esc(p.slug)+'"><span class="product-mark">'+esc(p.name[0])+'</span><span>'+esc(p.name)+'</span></button>').join(''):'';
 $('#addProduct').hidden=!owner();
 $('#currentPage').textContent=current==='product'?(getProduct()?.name||'Product'):nav.find(n=>n[0]===current)?.[1]||'Overview';
}
$('#nav').onclick=e=>{const b=e.target.closest('[data-page]');if(b)pick(b.dataset.page)};
$('#productNav').onclick=e=>{const b=e.target.closest('[data-product]');if(b)pick('product',b.dataset.product)};
$('#addProduct').onclick=()=>actions.addProduct();
async function loadView(){
 if(!actor)return;
 const v=++version;$('#refresh').disabled=true;content.innerHTML='<div class="empty"><div class="spinner"></div><p>Loading workspace…</p></div>';
 try{
  if(manager())overview=await admin('overview');
  const keys={overview:['usage','tickets'],products:[],product:['usage'],customers:['customers'],billing:['billing'],usage:['usage'],displays:['displays'],tickets:['tickets'],audit:['audit'],team:['team'],settings:[]}[current]||[];
  const data=await Promise.all(keys.map(async key=>[key,await admin(key)]));
  if(v!==version)return;
  for(const [key,val] of data)cache[key]=val;
  sidebar();render();$('#updated').textContent='Updated '+new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
 }catch(e){if(v!==version)return;if(e.status===401)return gate('Your session expired. Sign in again.');content.innerHTML=pageHead('Unable to load','The workspace could not retrieve its data.')+panel('Connection error','', '<div class="panel-body"><p class="error">'+esc(e.message)+'</p><br>'+button('Try again','refresh')+'</div>');sidebar();}
 finally{if(v===version)$('#refresh').disabled=false}
}
function chart(data,days=14){
 const end=new Date(), buckets=[];
 for(let i=days-1;i>=0;i--){const a=new Date(end);a.setUTCDate(a.getUTCDate()-i);const day=a.toISOString().slice(0,10),total=data.filter(x=>x.day===day).reduce((s,x)=>s+Number(x.micros),0);buckets.push({day,total})}
 const max=Math.max(...buckets.map(x=>x.total),1);const total=buckets.reduce((s,x)=>s+x.total,0);
 return '<div class="panel-body"><div class="chart-summary"><strong>'+money(total,1000000)+'</strong><small>Metered AI · last '+days+' days</small></div><div class="chart" aria-label="Daily usage chart">'+buckets.map((b,i)=>'<div class="chart-col" title="'+esc(b.day+': '+money(b.total,1000000))+'"><div class="chart-bar" style="height:'+Math.max(1,100*b.total/max)+'%;opacity:'+(b.total?1:.22)+'"></div><small>'+(i%3===0||i===buckets.length-1?esc(b.day.slice(5).replace('-','/')):'&nbsp;')+'</small></div>').join('')+'</div><small>UTC dates · reservations and reconciled usage, safety margin included.</small></div>';
}
function productTable(){
 return table(['Product','Access','Members','AI this month','Screens',''],products().map(p=>['<div class="table-product"><span class="product-mark">'+esc(p.name[0])+'</span><div><strong>'+esc(p.name)+'</strong><small>'+esc(p.slug)+'</small></div></div>',pill(p.enabled?'Invite access':'Closed preview',p.enabled?'good':''),count(p.active_memberships),money(p.ai_micros,1000000),count(p.displays),'<button class="secondary" data-product-link="'+esc(p.slug)+'">Manage ↗</button>']),'No products','Register a product to start managing it.','products');
}
function dashboards(){
 const rows=products(),sum=k=>rows.reduce((s,p)=>s+Number(p[k]||0),0);
 return pageHead('Overview','Manage and monitor your Launchline Labs products.',manager()?button('Invite customer','invite','primary'):'')+
 '<div class="workbar"><strong>Quick actions</strong><button class="secondary" data-go="customers">Find a customer</button>'+(owner()?button('Owner access','access:preview')+button('AI limits','editBudget'):'')+'<button class="secondary" data-go="audit">Audit log</button></div><div class="metric-grid">'+metric('Open tickets',count((cache.tickets?.tickets||[]).filter(t=>t.status==='open').length),'Support inbox','tickets',true)+metric('Active memberships',count(sum('active_memberships')),'Central accounts only','customers')+metric('AI budget consumed',money(sum('ai_micros'),1000000),'This month · metered usage','usage')+metric('Paired displays',count(sum('displays')),'All registered products','displays')+'</div>'+
 '<div class="grid-two">'+panel('AI usage','Centralized account activity',chart(cache.usage?.daily||[]),button('View usage','usage'))+
 panel('Platform status','Current integration state','<div class="panel-body">'+status('Labs backend','Connected to restricted database','Ready','good')+status('AXEL','Invited account access',rows.find(x=>x.slug==='axel')?.enabled?'Enabled':'Paused',rows.find(x=>x.slug==='axel')?.enabled?'good':'warn')+status('Stripe','Sandbox billing only',overview.stripeConfigured?'Configured':'Not connected',overview.stripeConfigured?'good':'warn')+status('Email delivery','Invitations sent manually','Pending','warn')+'</div>')+'</div>'+
 panel('Products','All products in your workspace',productTable(),owner()?button('Add product','addProduct'):'')+
 '<div class="callout"><strong>Launch controls</strong> — Live billing not connected. Public registration is closed. Owner-preview usage before the shared cap rollout is excluded.</div>';
}
function product(){
 const p=getProduct();if(!p)return pageHead('Product unavailable','Select a product from the sidebar.');
 return pageHead(p.name,'Product administration · '+p.slug,button('Invite customer','invite','primary'))+
 '<div class="metric-grid">'+metric('Pro',money(p.pro_cents)+'/mo','Monthly plan','billing',true)+metric('Extra',money(p.extra_cents)+'/mo','Monthly plan','billing')+metric('Displays',money(p.display_cents)+'/mo','Per dedicated screen','displays')+metric('Active memberships',count(p.active_memberships),count(p.active_trials)+' active trials','customers')+'</div>'+
 '<div class="grid-two">'+panel('Product access','Registration and feature controls','<div class="panel-body">'+status('Invited account access','Central accounts only',p.enabled?'Enabled':'Disabled',p.enabled?'good':'warn')+status('Trial enrollment','Closed until trial pool migration',p.trials_open?'Open':'Closed',p.trials_open?'warn':'good')+status('AI availability','Per-account metering',p.ai_enabled?'Enabled':'Paused',p.ai_enabled?'good':'warn')+(owner()&&p.slug==='axel'?'<div class="actions" style="margin-top:15px">'+button(p.enabled?'Pause invited access':'Enable invited access','toggleAccess')+'</div>':'')+'</div>')+panel('Usage limits','Plan and shared spending controls','<div class="panel-body">'+status('Pro allowance','Per membership period',money(p.pro_micros,1000000),'')+status('Extra allowance','Per membership period',money(p.extra_micros,1000000),'')+status('Trial allowance',p.trial_days+' days',money(p.trial_micros,1000000),'')+status('Trial pool','Per UTC month',money(p.pool_micros,1000000),'')+status('Global AI cap','All AXEL accounts · UTC month',money(p.global_micros,1000000),'')+(owner()?'<div class="actions" style="margin-top:15px">'+button('Edit budgets','editBudget')+'</div>':'')+'</div>')+'</div>'+
 panel('Product activity','Metered AI usage',chart(filtered(cache.usage?.daily||[])))+
 '<div class="subnav"><button class="secondary" data-go="customers">Customers</button><button class="secondary" data-go="billing">Subscriptions</button><button class="secondary" data-go="displays">Displays</button><button class="secondary" data-go="tickets">Support</button></div>';
}
function searchField(){return '<input class="search" id="tableSearch" type="search" placeholder="Search records…" aria-label="Search records">'}
function customers(){
 const rows=filtered(cache.customers?.customers||[]);
 const statusOf=r=>r.disabled?'Disabled':r.revoked?'Revoked':!r.membership?'Unassigned':new Date(r.ends_at)<=new Date()?'Expired':!r.email_verified_at?'Pending':!products().find(p=>p.slug===r.product)?.enabled?'Paused':'Active';
 const cards=rows.map(r=>{
  const state=statusOf(r);
  return '<article class="member" data-state="'+state+'"><div><strong>'+esc(r.email)+'</strong><small>'+esc(r.product?.toUpperCase()||'No product')+' · '+esc(r.trial?'Extra trial':r.plan?.toUpperCase()||'No plan')+' · '+(r.ends_at?'Ends '+date(r.ends_at):'No end date')+'</small></div>'+pill(state,state==='Active'?'good':state==='Disabled'||state==='Revoked'?'bad':'warn')+
  '<div class="actions">'+(owner()&&r.product==='axel'&&r.membership?button('Manage access','access:'+r.membership,'primary'):'')+
  (r.email_verified_at&&!r.disabled?button('Reset password','reset:'+r.id):'')+(overview.stripeConfigured&&r.membership?button('Test checkout','checkout:'+r.membership):'')+(r.membership&&!r.revoked?button('Revoke','revoke:'+r.membership,'danger'):'')+'</div></article>'
 }).join('');
 return pageHead('Customers','Private accounts and product access',button('Invite customer','invite','primary'))+
 (owner()&&(!productFilter||productFilter==='axel')?'<div class="workbar"><strong>AXEL · Owner preview</strong>'+button('Manage access','access:preview')+'</div>':'')+
 panel('Directory',count(rows.length)+' records','<div id="directory">'+cards+'</div><p id="noResults" class="panel-body" hidden>No matching accounts. Try another name or status.</p>'+
 (!rows.length?empty('No customers yet','Create a private invitation to get started.','customers'):''),
 '<div class="filters">'+searchField()+'<select id="memberFilter" aria-label="Filter by status"><option value="">All statuses</option>'+[...new Set(rows.map(statusOf))].map(x=>'<option>'+x+'</option>').join('')+'</select></div>')+
 '<p class="callout">Share invitation codes manually. Public sign-up is closed.</p>';
}
function billing(){
 const rows=cache.billing?.subscriptions||[];
 return pageHead('Subscriptions','Track Stripe sandbox subscription records. Live billing remains closed.')+
 '<div class="metric-grid">'+metric('Verified revenue','—','Requires live billing','billing',true)+metric('Test subscriptions',count(rows.length),'Most recent records','customers')+metric('Active sandbox',count(rows.filter(x=>x.status==='active').length),'Test-mode records only','billing')+metric('Billing integration',overview.stripeConfigured?'Ready':'Pending','Stripe sandbox','lock')+'</div>'+
 '<div class="callout warn"><strong>Sandbox only.</strong> '+(overview.stripeConfigured?'Test checkout is available from a customer record.':'Stripe test credentials are not configured. Reconnect Stripe before running checkout tests.')+' Test subscriptions never grant live entitlements or count as revenue.</div>'+
 panel('Test subscriptions','Newest 100 sandbox records',table(['Subscription','Membership','Status','Amount','Updated'],rows.map(r=>[esc(r.id),esc(r.membership),pill(r.status,r.status==='active'?'good':'warn'),money(r.amount_cents),clock(r.updated_at)]),'No sandbox subscriptions','Test checkouts will appear here after the Stripe webhook receives subscription events.','billing'),searchField());
}
function usage(){
 const rows=filtered(cache.usage?.daily||[]),totals=filtered(cache.usage?.current||[]),sum=k=>totals.reduce((s,r)=>s+Number(r[k]||0),0);
 return pageHead('AI & costs','Manage AI spending before each generation. All values reflect central accounts.',owner()?button('Edit budgets','editBudget','primary'):'')+
 '<div class="metric-grid">'+metric('Budget consumed',money(sum('total_micros'),1000000),'Current UTC month','usage',true)+metric('Trial consumption',money(sum('trial_micros'),1000000),'Current UTC month','usage')+metric('Requests',count(sum('requests')),'Reservations this month','usage')+metric('Trial pool',money(products().reduce((s,p)=>s+Number(p.pool_micros||0),0),1000000),'Configured monthly cap','lock')+'</div>'+
 panel('Usage over time','Last 14 UTC days',chart(rows))+
 panel('Daily ledger','Real reservations and settlement data',table(['UTC date','Product','Requests','Outstanding holds','Budget used'],rows.slice().reverse().map(r=>[esc(r.day),esc(r.product),count(r.requests),count(r.held),money(r.micros,1000000)]),'No usage recorded','Once invited accounts use AXEL, reservations and actual usage will appear here.','usage'))+
 '<div class="callout"><strong>Cost accounting</strong> — New AXEL preview and central usage are included; historical preview usage before rollout is excluded. Metered usage is a conservative budget charge, not an invoice from the API provider. Real provider billing and profit are not connected yet.</div>';
}
function displays(){
 const rows=filtered(cache.displays?.displays||[]);
 return pageHead('Displays','Inventory of paired and pending dedicated displays.')+
 panel('Display directory',count(rows.length)+' records',table(['Display','Mode','Product / account','Status','Paired',''],rows.map(r=>['<strong>'+esc(r.label)+'</strong>',esc(r.mode),'<strong>'+esc(r.product)+'</strong><small>'+esc(r.email)+'</small>',r.revoked_at?pill('Revoked','bad'):r.paired_at?pill('Paired','good'):new Date(r.pair_expires)<new Date()?pill('Expired','warn'):pill('Pending','warn'),clock(r.paired_at),r.revoked_at?'':button('Revoke','revokeDisplay:'+r.id,'danger')]),'No registered displays','Paired displays will appear here. Individual display interfaces have not been built yet.','displays'),searchField());
}
function tickets(){
 const rows=filtered(cache.tickets?.tickets||[]);
 return pageHead('Support','Review and resolve product support tickets.')+
 panel('Ticket inbox',count(rows.filter(r=>r.status==='open').length)+' open',table(['Subject','Product','Status','Created',''],rows.map(r=>['<strong>'+esc(r.subject)+'</strong><small>'+esc(r.body)+'</small>',esc(r.product),pill(r.status,r.status==='resolved'?'good':'warn'),clock(r.created_at),r.status==='open'?button('Resolve','resolve:'+r.id):'']), 'No support tickets','Customer feedback and requests will appear here.','tickets'),searchField());
}
function audit(){
 const rows=cache.audit?.events||[];
 return pageHead('Audit log','Read-only administrative activity. UTC timestamps are shown in your local time.')+
 panel('Recent events','Last 100 audit records',table(['Time','Action','Actor','Product','Details'],rows.map(r=>[clock(r.created_at),'<strong>'+esc(r.action)+'</strong>',esc(r.actor||'System'),esc(r.product||'—'),'<small>'+esc(JSON.stringify(r.detail||{}))+'</small>']),'No recorded actions','Administrative changes will appear here.','audit'),searchField());
}
function team(){
 const rows=cache.team?.team||[];
 return pageHead('Team & permissions','Manage staff access to the shared Labs workspace.',button('Invite staff','inviteStaff','primary'))+
 panel('Staff directory',count(rows.length)+' staff accounts',table(['Account','Role','Status','Created',''],rows.map(r=>['<strong>'+esc(r.email)+'</strong>',esc(r.role),r.disabled?pill('Disabled','bad'):r.email_verified_at?pill('Enrolled','good'):pill('Awaiting enrollment','warn'),date(r.created_at),r.role!=='owner'&&!r.disabled?button('Disable','disableStaff:'+r.id,'danger'):'']),'No staff','Enroll a staff account to begin.','customers'))+
 panel('Role permissions','Least-privilege access','<div class="panel-body">'+status('Owner','All management and owner-only budget, team and product actions','Full access','good')+status('Admin','Customers, reports, support and display management','Management','')+status('Support','Support ticket inbox and resolution','Limited','')+'</div>');
}
function settings(){
 return pageHead('Settings','Manage workspace access and infrastructure status.')+
 panel('Account','Your current session','<div class="panel-body">'+status('Signed in as',actor.email,actor.role,'good')+status('Authentication','Password (rate-limited)','Required','good')+status('Public registration','Invite-only preview','Closed','good')+'</div>')+
 panel('Integrations','Current platform configuration','<div class="panel-body">'+status('Database','Dedicated Labs data and audit schema','Connected','good')+status('Stripe billing','Sandbox only',overview.stripeConfigured?'Configured':'Not connected',overview.stripeConfigured?'good':'warn')+status('Email delivery','Manual invitation delivery','Pending','warn')+status('Legacy usage migration','Separate private preview ledger','Pending','warn')+'</div>')+
 '<div class="callout">Administrator enrollment and session protection are enforced by the server. Staff invitations require a one-time code and password. Live billing, email automation and display payment entitlements remain pending.</div>';
}
function render(){const pages={overview:dashboards,products:()=>pageHead('Products','Manage the Labs product catalog.',owner()?button('Add product','addProduct','primary'):'')+panel('Product directory','Connected and planned products',productTable()),product,customers,billing,usage,displays,tickets,audit,team,settings};content.innerHTML=(pages[current]||dashboards)();const search=$('#tableSearch');if(current==='customers'){const filter=$('#memberFilter');search.oninput=filter.onchange=()=>{const cards=[...content.querySelectorAll('.member')];for(const c of cards)c.hidden=!!((filter.value&&filter.value!==c.dataset.state)||!c.textContent.toLowerCase().includes(search.value.trim().toLowerCase()));$('#noResults').hidden=!cards.length||cards.some(c=>!c.hidden)};return}if(search)search.oninput=()=>{const q=search.value.toLowerCase();for(const row of content.querySelectorAll('tbody tr'))row.hidden=!row.textContent.toLowerCase().includes(q)}}
function modal(title,body){$('#modalTitle').textContent=title;$('#modalBody').innerHTML=body;$('#modalError').textContent='';if(!dialog.open)dialog.showModal()}
function closeModal(){if(modalWork)return;dialog.close()}
$('#closeModal').onclick=closeModal;dialog.oncancel=e=>{if(modalWork)e.preventDefault()};dialog.onclose=()=>{$('#modalBody').replaceChildren();$('#modalError').textContent=''};
function form(title,fields,label,fn){modal(title,'<form id="actionForm">'+fields+'<div class="modal-foot"><button class="secondary" type="button" data-cancel>Cancel</button><button class="primary" type="submit">'+esc(label)+'</button></div></form>');const f=$('#actionForm');f.querySelector('[data-cancel]').onclick=closeModal;f.onsubmit=async e=>{e.preventDefault();if(modalWork)return;const data=new FormData(f);modalWork=true;busyForm(f,true);$('#modalError').textContent='';try{await fn(data)}catch(e){$('#modalError').textContent=e.message}finally{modalWork=false;if(f.isConnected)busyForm(f,false)}}}
const finish=(msg)=>{dialog.close();toast(msg);loadView()};
function secret(title,fields){modal(title,'<div class="callout warn">Copy these values now. They are not stored in the portal or sent automatically. Share only with the intended recipient.</div>'+fields.filter(x=>x[1]).map(([name,value])=>'<div class="secret" style="margin-bottom:10px"><label>'+esc(name)+'</label><code>'+esc(value)+'</code><button class="secondary" data-copy>Copy</button></div>').join('')+'<div class="modal-foot"><button class="primary" data-done>Done</button></div>');$('#modalBody').querySelectorAll('[data-copy]').forEach(b=>b.onclick=()=>navigator.clipboard.writeText(b.previousElementSibling.textContent).then(()=>toast('Copied.')).catch(()=>toast('Copy manually.',true)));$('[data-done]').onclick=()=>finish('Saved.')}
function options(selected){return products().map(p=>'<option value="'+esc(p.slug)+'" '+(p.slug===selected?'selected':'')+'>'+esc(p.name)+'</option>').join('')}
function confirmAction(title,desc,label,fn){form(title,'<div class="callout warn">'+esc(desc)+'</div>',label,fn)}
const actions={
 refresh:loadView,usage:()=>pick('usage'),
 inviteStaff:()=>form('Invite staff','<label>Work email<input type="email" name="email" required></label><label>Role<select name="role"><option value="support">Support</option><option value="admin">Administrator</option></select></label><small>Invitation expires after 24 hours. Staff must set a password. Share the token securely.</small>','Create staff invitation',async d=>{const r=await admin('staff.invite',Object.fromEntries(d));secret('Staff invitation',[['Invitation code',r.invitation]])}),
 addProduct:()=>form('Add product','<label>Product name<input name="name" maxlength="60" required placeholder="New product"></label><label>Product identifier<input name="product" pattern="[a-z][a-z0-9-]{1,39}" required placeholder="product-name"></label><small>New products are disabled with zero budgets until integrated.</small>','Create product',async d=>{await admin('product.add',Object.fromEntries(d));finish('Product registered.');}),
 invite:()=>form('Private customer invitation','<label>Email address<input type="email" name="email" required placeholder="customer@example.com"></label><label>Product<select name="product">'+options(productFilter||'axel')+'</select></label><label>Plan<select name="plan"><option value="extra">Extra</option><option value="pro">Pro</option></select></label><label class="check-label"><input type="checkbox" name="trial" '+(!products().some(p=>p.slug===(productFilter||'axel')&&p.trials_open)?'disabled':'')+' >7-day trial</label><small>Trial enrollment remains closed until the former preview meter is reconciled. Paid-plan invitations are manual, 30-day preview access and do not charge anyone.</small>','Create invitation',async d=>{const r=await admin('invite',{email:d.get('email'),product:d.get('product'),plan:d.has('trial')?'extra':d.get('plan'),trial:d.has('trial')});secret('Invitation created',[['Account acceptance token',r.invitation],['AXEL access code',r.accessCode]])}),
 toggleAccess:()=>{const p=getProduct();if(!p)return;confirmAction(p.enabled?'Pause invited access':'Enable invited access',p.enabled?'This stops centrally invited members from using the product. The owner preview stays available.':'This enables privately invited AXEL accounts only. Public registration and billing stay closed.','Confirm change',async()=>{await admin('product.enabled',{product:p.slug,enabled:!p.enabled});finish('Access updated.')})},
 editBudget:()=>{const p=getProduct()||products().find(x=>x.slug==='axel');if(!p)return;const fields=[['pro_micros','Pro monthly allowance',1.5],['extra_micros','Extra monthly allowance',3],['trial_micros','Trial allowance',.25],['pool_micros','Monthly trial pool',10],['global_micros','Global monthly AI cap',1000]];form('AI budgets · '+p.name,'<div class="form-grid">'+fields.map(([k,n,max])=>'<label>'+n+' ($)<input type="number" min="0" max="'+max+'" step="0.01" name="'+k+'" value="'+(p[k]/1000000).toFixed(2)+'" required></label>').join('')+'<label>Trial length (days)<input type="number" min="1" max="7" name="trial_days" value="'+p.trial_days+'" required></label><label class="check-label"><input type="checkbox" name="ai_enabled" '+(p.ai_enabled?'checked':'')+'> Enable metered AI</label></div><small>Plan limits may be lowered within the original maximums. The global cap includes preview accounts and all invited accounts; plan allowances apply to centralized memberships.</small>','Save limits',async d=>{const values=Object.fromEntries(fields.map(([k])=>[k,Math.round(Number(d.get(k))*1000000)]));values.trial_days=Number(d.get('trial_days'));values.ai_enabled=d.has('ai_enabled');await admin('policy',{product:p.slug,values});finish('Budgets updated.')})}
};
async function editAccess(id){
 const row=cache.customers?.customers?.find(r=>r.membership===id);
 const name=id==='preview'?'Owner preview':row?.email;
 if(!name||!owner())return;
 try{
  const seq=version,data=await admin('access.get',{id});if(seq!==version||!owner())return;
  const groups=[['Plan and display',[['extra','Extra bundle'],['computer','Computer Mode · one screen']]],['Assistant',[['ai','Cloud AI'],['detailed','Detailed responses'],['vision','Vision'],['analyze','File analysis'],['live','Live voice'],['personalize','Name and color']]],['Home and widgets',[['devices','Device controls'],['room','Room designer'],['weather','Weather'],['scores','Sports scores'],['music','Spotify'],['layouts','Saved layouts'],['studio','Studio'],['projector','Projector']]]];
  const fields=groups.map(([title,items])=>'<fieldset style="min-width:0;border:0;margin:0;padding:0"><legend style="color:var(--mint);padding:12px 0">'+title+'</legend>'+items.map(([key,label])=>'<label style="display:grid;grid-template-columns:1fr minmax(104px,40%);align-items:center;gap:8px;padding:6px 0">'+label+'<select name="'+key+'">'+[['','Default'],['grant','Comp'],['deny','Block']].map(([v,t])=>'<option value="'+v+'" '+((data.rules[key]||'')===v?'selected':'')+'>'+t+'</option>').join('')+'</select></label>').join('')+'</fieldset>').join('');
  form('Manage access','<strong>'+esc(name)+'</strong><small>AXEL · '+(row?esc(row.plan.toUpperCase())+' · '+(row.revoked?'Revoked':date(row.ends_at)):'Owner preview')+'</small><p>Comp grants a feature at no charge. Block removes it. Individual choices override the Extra bundle. Default restores plan behavior.</p><div id="accessSummary" role="status"></div><div class="rules">'+fields+'</div>'+(data.bound?'<label class="check-label"><input type="checkbox" name="release">Release linked computer</label>':'')+'<small>Computer Mode links to the first browser that opens it. Billing, membership dates and AI budgets stay unchanged. Blocking cloud AI also stops Vision and file analysis.</small><button type="button" class="secondary" id="accessDefaults">Restore defaults</button>','Save access',async d=>{
   const rules=Object.fromEntries([...d].filter(([k,v])=>k!=='release'&&v));
   await admin('access.set',{id,version:data.version,rules,release:d.has('release')});finish('Access saved. Reopen AXEL to refresh menus.');
  });
  const selects=[...$('#actionForm').querySelectorAll('select')];
  const update=()=>{
   for(const el of selects)el.dataset.rule=el.value;
   $('#accessSummary').textContent=selects.filter(el=>el.value==='grant').length+' comped · '+selects.filter(el=>el.value==='deny').length+' blocked · '+(data.bound?'Computer linked':'No linked computer');
  };
  $('#actionForm').onchange=update;update();
  $('#accessDefaults').onclick=()=>{for(const el of selects)el.value='';update()};
 }catch(e){toast(e.message,true)}
}
content.onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.productLink)return pick('product',b.dataset.productLink);if(b.dataset.go)return pick(b.dataset.go,productFilter);const [op,id]=(b.dataset.action||'').split(':');if(actions[op])return actions[op]();
 if(op==='access')return editAccess(id);
 if(op==='disableStaff')confirmAction('Disable staff access','This immediately invalidates the staff account and its sessions.','Disable staff',async()=>{await admin('staff.disable',{id});finish('Staff access disabled.')});
 if(op==='revoke')confirmAction('Revoke access',esc(cache.customers.customers.find(r=>r.membership===id)?.email||'')+' · This ends the membership’s product access immediately.','Revoke membership',async()=>{await admin('revoke',{id});finish('Access revoked.')});
 if(op==='revokeDisplay')confirmAction('Revoke display','This invalidates the pairing and device credential.','Revoke display',async()=>{await admin('display.revoke',{id});finish('Display revoked.')});
 if(op==='resolve')confirmAction('Resolve ticket','Mark this support ticket resolved.','Resolve',async()=>{await admin('ticket.resolve',{id});finish('Ticket resolved.')});
 if(op==='reset')confirmAction('Issue password reset','This creates a one-time reset code, valid for 30 minutes. Send it securely to the account owner.','Issue reset code',async()=>{const r=await admin('reset',{id});secret('Password reset',[['Reset token',r.resetToken]])});
 if(op==='checkout')confirmAction('Create sandbox checkout','Only a Stripe test session will be created. No real charges or entitlements.','Create test checkout',async()=>{const r=await admin('test.checkout',{id});const url=new URL(r.url);if(url.protocol!=='https:'||url.hostname!=='checkout.stripe.com')throw Error('Unexpected checkout link');modal('Sandbox checkout','<div class="callout">This link is for testing only.</div><a class="primary wide" rel="noopener noreferrer" target="_blank" href="'+esc(url.href)+'">Open Stripe checkout ↗</a>')});
};
start();
