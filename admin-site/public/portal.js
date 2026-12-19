function memberName(u){
 const usable=v=>{const s=String(v||'').trim();return /^(?:@?user_[a-f0-9]{16}|fren)$/i.test(s)?'':s;};
 return usable(u.displayName)||usable(u.fullName)||usable(u.full_name)||usable(u.username)||usable(u.name)||'Member';
}
function memberUsername(u){return /^@?user_[a-f0-9]{16}$/i.test(u.username||'')?'':u.username;}
const $=s=>document.querySelector(s),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let data,section=location.pathname==='/admin'?'overview':'campaigns',pending=false;
const money=c=>(c/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
async function api(path,body){const r=await fetch('/api/portal/'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(path.startsWith('broadcast')?55000:15000)});const d=await r.json();if(!r.ok){if(r.status===401)loggedOut();throw Error(d.error||'Request failed.');}return d;}
function loggedOut(){$('#workspace').hidden=true;$('#login').hidden=false;$('#logout').hidden=true;data=null;if(location.pathname!=='/admin')partnerAuth();}
function status(text){$('#feedback').textContent=text;}
async function refresh(){data=await api('dashboard');$('#login').hidden=true;$('#workspace').hidden=false;$('#logout').hidden=false;render();}
async function action(button,fn){if(pending)return;pending=true;button.disabled=true;status('Saving…');try{await fn();status('Saved.');}catch(e){status(e.message);}finally{pending=false;if(button.isConnected)button.disabled=false;}}
const field=(name,label,type='text',value='')=>`<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" required></label>`;
const area=(name,label)=>`<label>${label}<textarea name="${name}" required></textarea></label>`;
const formData=f=>Object.fromEntries(new FormData(f));
function render(){if(data.mustChangePassword){$('#workspace').innerHTML='<h1>Set your password.</h1><div id="panel"></div>';adminPasswordPanel(true);return;}if(data.role==='brand'&&data.account&&!data.project){onboarding();return;}const admin=data.role==='admin',cs=data.campaigns,total=cs.reduce((n,c)=>n+c.completed,0),paid=cs.reduce((n,c)=>n+c.paid_cents,0);
 if(admin){renderAdminShell();return;}
 $('#workspace').innerHTML=`<p class="eyebrow">${admin?'PRUVO OPERATIONS':esc(data.name)}</p><div class="section-head"><h1>${admin?'Manage PRUVO.':'Manage your campaigns.'}</h1><button id="refresh">Refresh</button></div><div class="stats"><div class="stat"><span>CAMPAIGNS</span><strong>${cs.length}</strong><small>Latest 100 campaigns</small></div><div class="stat"><span>COMPLETIONS</span><strong>${total}</strong><small>Verified task completions</small></div><div class="stat"><span>RECORDED PAYMENTS</span><strong>${money(paid)}</strong><small>Manually confirmed by PRUVO</small></div></div><nav>${['campaigns',...(admin?['challenge','broadcast','users','security','analytics','reward-settings','brands','rewards','audit']:['project'])].map(s=>`<button data-section="${s}" aria-pressed="${section===s}">${s==='reward-settings'?'Earning settings':s==='campaigns'&&admin?'Tasks':s[0].toUpperCase()+s.slice(1)}</button>`).join('')}</nav><div id="panel"></div>`;
 $('#refresh').onclick=()=>refresh().catch(e=>status(e.message));document.querySelectorAll('[data-section]').forEach(b=>b.onclick=()=>{section=b.dataset.section;render();});
 if(section==='challenge'&&admin)challengePanel();else if(section==='broadcast'&&admin)broadcastPanel();else if(section==='users'&&admin)userList();else if(section==='security'&&admin)adminPasswordPanel();else if(section==='analytics'&&admin)analyticsPanel();else if(section==='project'&&!admin)projectPanel();else if(section==='brands'&&admin)brands();else if(section==='rewards'&&admin)rewards();else if(section==='reward-settings'&&admin)earningSettings();else if(section==='audit'&&admin)adminAuditPanel();else campaigns(admin);
}
function campaigns(admin){$('#panel').innerHTML=`${true?`<details class="card"><summary>+ ${admin?'Publish a task':'Create a campaign'}</summary><p>${admin?'Publish a task with content, one question and a tPRU reward. It appears under Tasks → Partner Tasks.':'Submit content and one question for PRUVO review.'}</p><form id="campaign-form">${field('title','Campaign title')}${field('url','Official product link','url')}${area('lesson','Campaign content (40–2,500 characters)')}${field('question','Completion question')}${field('a','Answer option 1')}${field('b','Answer option 2')}${field('c','Answer option 3')}<label>Correct answer<select name="correct"><option value="0">Option 1</option><option value="1">Option 2</option><option value="2">Option 3</option></select></label><div class="grid">${field('reward','tPRU per successful participant','number',100)}${field('budget','Total tPRU reward budget','number',10000)}</div><p>No payment is collected by this form. Campaign fees and reward budget are agreed with PRUVO before approval.</p><button class="primary">${admin?'Publish task':'Submit for review'}</button></form></details>`:''}<h2>${admin?'Review & performance':'Your campaigns'}</h2>${data.campaigns.map(c=>`<article class="card"><span class="pill">${esc(c.status)}</span><h3>${esc(c.title)}</h3><small>${esc(c.brandName)} · ${c.reward} tPRU per completion</small><div class="metrics"><span><b>${c.started}</b>Unique participants started</span><span><b>${c.completed}</b>Completed</span><span><b>${c.remaining.toLocaleString()}</b>tPRU remaining</span><span><b>${c.costPerCompletion===null?'—':money(c.costPerCompletion*100)}</b>Recorded cost / completion</span>${[7,30].map(days=>`<span><b>${c['d'+days].eligible?Math.round(c['d'+days].returned/c['d'+days].eligible*100)+'%':'—'}</b>D${days} return · ${c['d'+days].returned}/${c['d'+days].eligible} eligible</span>`).join('')}</div><p>Payment recorded: ${money(c.paid_cents)}. Learning checks are not proof of unique humans or external product usage. Return rates measure recorded PRUVO visits 7–8 or 30–31 days after completion, only for mature cohorts.</p>${!admin&&c.status==='active'?`<button data-pause-campaign="${c.id}">Pause campaign</button>`:''}${c.review_note?`<p>Review: ${esc(c.review_note)}</p>`:''}<details><summary>Campaign content</summary><p>${esc(c.lesson)}</p><a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">Open product website ↗</a><p>${esc(c.question)}</p><ol>${c.options.map((x,i)=>`<li>${esc(x)}${i===c.correct?' ✓':''}</li>`).join('')}</ol></details>${admin?`<form data-task-reward="${c.id}" class="review"><h3>Task reward</h3><div class="grid">${field('reward','tPRU per completion','number',c.reward)}${field('budget','Total tPRU budget','number',c.budget)}</div><small>Applies to future completions, including tasks in progress. Previous awards stay unchanged.</small><button>Save task reward</button></form>`:''}${admin?`<form class="review" data-review="${c.id}"><div class="grid"><label>Status<select name="status">${['active','paused','rejected'].map(x=>`<option ${c.status===x?'selected':''}>${x}</option>`).join('')}</select></label>${field('paid','Total USD payment actually received','number',(c.paid_cents/100).toFixed(2))}</div><label>Review note<input name="note" maxlength="500" value="${esc(c.review_note)}"></label><small>Approve only agreed budgets and safe content. Record actual payment; never proposals or estimates.</small><button class="primary">Save decision</button></form>`:''}</article>`).join('')||'<p class="empty">No campaigns yet. Your first campaign starts here.</p>'}`;
 document.querySelectorAll('[data-task-reward]').forEach(f=>f.onsubmit=e=>{e.preventDefault();const c=data.campaigns.find(x=>x.id===f.dataset.taskReward);action(e.submitter,async()=>{const d=formData(f);await api('task-reward',{id:c.id,reward:Number(d.reward),budget:Number(d.budget),expectedReward:c.reward,expectedBudget:c.budget});await refresh();});});
 document.querySelectorAll('[data-pause-campaign]').forEach(b=>b.onclick=()=>action(b,async()=>{await api('pause-campaign',{id:b.dataset.pauseCampaign});await refresh();}));
 const f=$('#campaign-form');if(f){f.dataset.key=crypto.randomUUID();f.onsubmit=e=>{e.preventDefault();action(f.querySelector('button'),async()=>{const d=formData(f);await api(admin?'task':'campaign',{...d,requestKey:f.dataset.key,options:[d.a,d.b,d.c],correct:Number(d.correct),reward:Number(d.reward),budget:Number(d.budget)});await refresh();});};}
 document.querySelectorAll('[data-review]').forEach(f=>{f.elements.paid.step='0.01';f.onsubmit=e=>{e.preventDefault();action(f.querySelector('button'),async()=>{const d=formData(f);await api('review',{id:f.dataset.review,status:d.status,note:d.note,paidCents:Math.round(Number(d.paid)*100)});await refresh();});};});
}
function brands(){ $('#panel').innerHTML=`<form class="card" id="brand-form"><h2>Invite a brand</h2>${field('name','Brand name')}<button class="primary">Create private access code</button></form><div id="invite-result"></div>${data.brands.map(b=>`<div class="card"><h3>${esc(b.name)}</h3><span class="pill">${b.disabled?'Disabled':'Active'}</span>${!b.disabled?`<div class="actions"><button data-invite="${b.id}">New sign-in code</button><button data-disable="${b.id}">Disable access & pause campaigns</button></div>`:''}</div>`).join('')}`;
 async function invite(d){const r=await api('invite',d);$('#invite-result').innerHTML=`<div class="secret"><b>Copy this code now. It is shown only once.</b><small>Share privately with this brand. Sign in at ${esc(location.origin)}/brands. Expires in 24 hours; one use.</small><textarea readonly aria-label="Brand access code">${esc(r.code)}</textarea></div>`;$('#invite-result textarea').select();}
 $('#brand-form').onsubmit=e=>{e.preventDefault();action(e.submitter,()=>invite(formData(e.target)));};document.querySelectorAll('[data-invite]').forEach(b=>b.onclick=()=>action(b,()=>invite({brandId:b.dataset.invite})));document.querySelectorAll('[data-disable]').forEach(b=>b.onclick=()=>{if(confirm('Disable this brand and pause its active campaigns?'))action(b,async()=>{await api('disable-brand',{id:b.dataset.disable});await refresh();});});
}
function rewards(){ $('#panel').innerHTML=`<details class="card"><summary>+ Publish a real reward</summary><p>Add only benefits you can fulfil. One redemption per user. tPRU is reserved immediately; cancellation refunds it.</p><form id="offer-form">${field('title','Reward title')}${area('description','Benefit and delivery timeframe')}${area('terms','Eligibility, expiry and redemption terms')}<div class="grid">${field('cost','Cost in tPRU','number',500)}${field('stock','Available quantity','number',10)}</div><button class="primary">Publish reward</button></form></details><h2>Reward catalogue</h2>${data.offers.map(o=>`<div class="card"><h3>${esc(o.title)}</h3><p>${o.cost} tPRU · ${o.stock} total stock · ${esc(o.status)}</p>${o.status==='active'?`<button data-pause="${o.id}">Pause offer</button>`:''}</div>`).join('')||'<p class="empty">No offers published. Users see an honest empty state.</p>'}<h2>Redemption fulfilment</h2>${data.redemptions.map(r=>`<div class="card"><span class="pill">${esc(r.status)}</span><h3>${esc(r.title)}</h3><small>${esc(memberName(r))} · ${r.cost} tPRU · ${new Date(r.created_at).toLocaleString()}</small>${r.status==='pending'?`<form data-fulfill="${r.id}"><label>Outcome<select name="status"><option value="fulfilled">Deliver benefit</option><option value="cancelled">Cancel & refund tPRU</option></select></label>${area('delivery','Private delivery code / instructions, or cancellation reason')}<button class="primary">Confirm outcome</button></form>`:`<p>${esc(r.delivery)}</p>`}</div>`).join('')||'<p class="empty">No redemptions yet.</p>'}`;
 $('#offer-form').onsubmit=e=>{e.preventDefault();action(e.submitter,async()=>{const d=formData(e.target);await api('offer',{...d,cost:Number(d.cost),stock:Number(d.stock)});await refresh();});};document.querySelectorAll('[data-pause]').forEach(b=>b.onclick=()=>action(b,async()=>{await api('pause-offer',{id:b.dataset.pause});await refresh();}));document.querySelectorAll('[data-fulfill]').forEach(f=>f.onsubmit=e=>{e.preventDefault();action(e.submitter,async()=>{await api('fulfill',{id:f.dataset.fulfill,...formData(f)});await refresh();});});
}
$('#login-form').onsubmit=e=>{e.preventDefault();action(e.submitter,async()=>{await api('login',{code:e.target.elements.code.value});e.target.reset();await refresh();});};
$('#logout').onclick=()=>action($('#logout'),async()=>{await api('logout',{});loggedOut();});
refresh().catch(e=>{loggedOut();if(!/Sign in/.test(e.message))status(e.message);});

function earningSettings(){
 const rules=data.rewardPolicy;
 const tierLabel=t=>t.to===null?`${t.from}+ qualified friends`:t.from===t.to?`Friend #${t.from}`:`Friends ${t.from}–${t.to}`;
 $('#panel').innerHTML=`<form class="card" id="earning-settings"><h2>Earning settings</h2><p>Saved changes apply to new claims, referral qualifications and task completions, including tasks in progress. Existing balances and completed rewards are not recalculated.</p><h3>Daily and streak rewards</h3><div class="grid">${field('daily','Daily claim (tPRU)','number',rules.daily)}${field('streak7','7-day streak bonus (tPRU)','number',rules.streak7)}${field('streak30','30-day streak bonus (tPRU)','number',rules.streak30)}</div><h3>One-time referral bonuses</h3><p>A friend counts after profile completion; no task is required.</p><div class="grid">${rules.bonuses.map((t,i)=>field('bonus'+i,tierLabel(t)+' · tPRU','number',t.points)).join('')}</div><h3>Referral earning shares</h3><p>Shares apply to future direct-friend earnings. A friend's reward is not reduced.</p><div class="grid">${rules.tiers.map((t,i)=>field('tier'+i,tierLabel(t)+' · %','number',t.percent)).join('')}</div><details><summary>Retired one-time task settings</summary><div class="grid">${data.builtinTasks.map(q=>field(q.id,q.title+' · tPRU','number',rules.taskRewards[q.id])).join('')}</div></details><p>Revision ${rules.revision}. All amounts must be positive whole numbers. Higher referral tiers cannot pay less than lower tiers.</p><button class="primary">Save earning settings</button></form>`;
 $('#earning-settings').onsubmit=e=>{e.preventDefault();const values=formData(e.target);const settings={daily:Number(values.daily),streak7:Number(values.streak7),streak30:Number(values.streak30),bonuses:rules.bonuses.map((t,i)=>({...t,points:Number(values['bonus'+i])})),tiers:rules.tiers.map((t,i)=>({...t,percent:Number(values['tier'+i])})),taskRewards:Object.fromEntries(data.builtinTasks.map(q=>[q.id,Number(values[q.id])]))};action(e.submitter,async()=>{await api('reward-settings',{revision:rules.revision,settings});await refresh();});};
}
if(location.pathname==='/admin'){
 document.documentElement.dataset.portal='admin';
 document.title='PRUVO — Admin';
 $('header>span').textContent='ADMIN WORKSPACE';
 $('#login .eyebrow').textContent='PRUVO ADMIN';
 $('#login h1').textContent='Manage your app.';
 $('#login p:not(.eyebrow)').textContent='Publish tasks, manage rewards and update referral earnings.';
 $('#login>small').textContent='Sign in with your administrator ID and password.';
 $('#login-form').innerHTML='<label>Admin ID<input name="username" autocomplete="username" required maxlength="60"></label><label>Password<input name="password" type="password" autocomplete="current-password" required maxlength="128"></label><button class="primary">Sign in</button>';
 $('#login-form').onsubmit=e=>{e.preventDefault();action(e.submitter,async()=>{await api('admin-signin',formData(e.target));e.target.reset();await refresh();});};
}

function projectForm(){const p=data.project||{};return `<form id="project-form" class="card"><div class="grid">${field('name','Project name','text',data.project?data.name:'')}${field('website','Official website','url',p.website||'')}</div><label>Category<select name="category">${['Web3','DeFi','Gaming','AI','Infrastructure','Consumer','Other'].map(c=>`<option${p.category===c?' selected':''}>${c}</option>`).join('')}</select></label><label>About your project<textarea name="description" minlength="40" maxlength="1500" required placeholder="Describe your product and the audience it serves.">${esc(p.description||'')}</textarea></label><label>Growth objective<textarea name="goal" minlength="10" maxlength="500" required placeholder="What would you like your first campaign to achieve?">${esc(p.goal||'')}</textarea></label><small>Saving your project creates your private workspace. Campaigns require PRUVO review before appearing to participants.</small><button class="primary">${data.project?'Save project':'Create project & open dashboard'}</button></form>`;}
function bindProject(){const f=$('#project-form');f.onsubmit=e=>{e.preventDefault();action(e.submitter,async()=>{await api('project',formData(f));section='campaigns';await refresh();});};}
function onboarding(){$('#workspace').innerHTML=`<p class="eyebrow">ACCOUNT CREATED · ADD YOUR PROJECT</p><h1>Introduce your project.</h1><p>Your workspace starts with a project profile. You can update it at any time.</p>${projectForm()}`;bindProject();}
function projectPanel(){$('#panel').innerHTML=`<h2>Your project</h2><p>Account: ${esc(data.account?.email||'Invited partner')}</p>${projectForm()}${data.account?'<div class="card"><h2>Account sign-in</h2><div id="google-link"></div></div>':''}`;bindProject();if(data.account){if(data.googleLinked)$('#google-link').textContent='Google is connected to this workspace.';else googleButton($('#google-link'),true);}}
function recoveryScreen(key){$('#login').innerHTML=`<p class="eyebrow">KEEP YOUR ACCOUNT SAFE</p><h1>Save your recovery key.</h1><p>This key restores access if you forget your password. Keep it privately in a password manager. It is shown only once; PRUVO does not send a recovery email.</p><textarea id="recovery-key" readonly aria-label="Account recovery key">${esc(key)}</textarea><button id="download-key">Download recovery key</button><button class="primary" id="continue-account">I saved my key — continue</button>`;$('#download-key').onclick=()=>{const u=URL.createObjectURL(new Blob(['PRUVO partner account recovery key\n\n'+key+'\n\nKeep private. Use with your account email at /brands.'],{type:'text/plain'})),a=document.createElement('a');a.href=u;a.download='PRUVO-account-recovery.txt';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};$('#continue-account').onclick=()=>{key='';$('#recovery-key').value='';refresh().catch(e=>status(e.message));};}
function partnerAuth(mode='signin'){
 const signup=mode==='signup',recover=mode==='recover';
 $('#login').innerHTML=`<p class="eyebrow">PRUVO FOR BRANDS</p><h1>${signup?'Your next community starts here.':recover?'Recover your workspace.':'Welcome back.'}</h1><p>${signup?'Create your account, add your project and prepare your first campaign.':recover?'Use your saved recovery key to set a new password. This signs out your other sessions.':'Sign in to manage your project and campaigns.'}</p><div class="actions"><button data-auth="signup" aria-pressed="${signup}">Create account</button><button data-auth="signin" aria-pressed="${!signup&&!recover}">Sign in</button></div><div id="google-auth"></div><form id="partner-auth" class="card">${signup?field('name','Your full name'):''}<label>Work email<input name="email" type="email" autocomplete="email" maxlength="254" required></label>${recover?'<label>Recovery key<input name="recovery" type="password" autocomplete="off" maxlength="100" required></label>':''}<label>${recover?'New password':'Password'}<input name="password" type="password" autocomplete="${signup||recover?'new-password':'current-password'}" minlength="12" maxlength="128" required></label>${signup||recover?'<small>Use at least 12 characters. A password manager is recommended.</small>':''}<button class="primary">${signup?'Create account':recover?'Reset password':'Sign in'}</button></form><button data-auth="${recover?'signin':'recover'}">${recover?'Back to sign in':'Forgot password?'}</button><small>No access code required. Campaigns are reviewed before publication.</small>`;
 if(!recover)googleButton($('#google-auth'));
 document.querySelectorAll('[data-auth]').forEach(b=>b.onclick=()=>{status('');partnerAuth(b.dataset.auth);});
 $('#partner-auth').onsubmit=e=>{e.preventDefault();action(e.submitter,async()=>{const r=await api(mode,formData(e.target));e.target.reset();if(r.recovery)recoveryScreen(r.recovery);else await refresh();});};
}
if(location.pathname!=='/admin'){document.documentElement.dataset.portal='partner';partnerAuth();}

async function googleButton(container,link=false){
 if(!container)return;
 try{const response=await fetch('/api/portal/google/config',{credentials:'same-origin',signal:AbortSignal.timeout(10000)});if(!response.ok)return;const config=await response.json();if(!container.isConnected||!config.enabled)return;
 const button=document.createElement('button');button.type='button';button.className='google-signin';button.textContent=link?'Connect Google':'Continue with Google';
 button.onclick=()=>action(button,async()=>{const result=await api(link?'google/link':'google/start',{});location.assign(result.url);});container.replaceChildren(button);
 }catch{ /* Email sign-in remains available if provider configuration cannot load. */ }
}
if(location.pathname==='/brands'){
 const reason=new URLSearchParams(location.search).get('auth_error');if(reason){status(reason.slice(0,300));history.replaceState(null,'',location.pathname);}
}

let analyticsRequest=0,analyticsRange={},analyticsView='tasks',analyticsTask='',analyticsMemberPage=1,analyticsParticipants='completed';
async function analyticsPanel(){
 const request=++analyticsRequest,panel=$('#panel'),view=analyticsView;
 panel.innerHTML='<p role="status">Loading reports…</p>';
 const to=analyticsRange.to||new Date().toISOString().slice(0,10);
 const from=analyticsRange.from||new Date(Date.parse(to)-6*86400000).toISOString().slice(0,10);
 const params={from,to,...(view==='tasks'?{task:analyticsTask,page:analyticsMemberPage,participants:analyticsParticipants}:{})};
 try{
  const r=await api((view==='tasks'?'analytics-tasks?':'analytics?')+new URLSearchParams(params));
  if(request!==analyticsRequest||section!=='analytics'||!panel.isConnected||data?.role!=='admin')return;
  let html=`<nav class="report-tabs" aria-label="Report categories">${[['tasks','Task performance'],['audience','Audience & retention'],['rewards','Rewards & ads'],['growth','Referral growth']].map(([id,label])=>`<button data-report-view="${id}" aria-pressed="${view===id}">${label}</button>`).join('')}</nav><form id="analytics-range" class="grid"><label>From (UTC)<input type="date" name="from" value="${r.from}" required></label><label>To (UTC)<input type="date" name="to" value="${r.to}" max="${new Date().toISOString().slice(0,10)}" required></label><button>Apply dates</button></form><div class="admin-report-controls"><div class="admin-period">${[1,7,30,90].map(n=>`<button data-report-days="${n}">${n===1?'Today':n+' days'}</button>`).join('')}</div><button id="analytics-export">Export this report</button></div><p class="admin-freshness">UTC · ${esc(r.from)} – ${esc(r.to)} · Generated ${esc(new Date(r.generatedAt).toISOString())}${view==='tasks'?'':' · Cached up to 60 seconds'}</p>`;
  const groups=[['Report',[{view,from:r.from,to:r.to,timezone:'UTC',generatedAt:new Date(r.generatedAt).toISOString(),task:r.selected||'all'}]]];
  if(view==='tasks'){
   const selected=r.tasks.find(t=>t.id===r.selected),s=r.summary;
   html+=`<form id="task-report-filter" class="grid"><label>Task<select name="task"><option value="">All tasks</option>${r.tasks.map(t=>`<option value="${esc(t.id)}" ${t.id===r.selected?'selected':''}>${esc(t.title)} · ${esc(t.type)}${t.active?'':' · inactive'}</option>`).join('')}</select></label><button>View task</button></form><h2>${esc(selected?.title||'All task participation')}</h2><p>Task DAU / WAU / MAU count successful completions, not app visits. Windows end on ${esc(r.to)} UTC.</p>`;
   html+=adminStats([['Task DAU',s.dau,'Selected end date'],['Task WAU',s.wau,'Unique completers · trailing 7 days'],['Task MAU',s.mau,'Unique completers · trailing 30 days'],['Unique completers',s.users,'Entire selected range'],['Completions',s.completions,'Recorded successful outcomes'],['tPRU issued',s.points,'Selected task outcomes only']]);
   html+=`<article class="card"><h2>Task-by-task performance</h2><p>Users are unique within each task. A user completing multiple tasks appears in each row. “—” means starts are not tracked.</p><div class="report-table"><table><thead><tr><th>Task</th><th>Category</th><th>Recorded starters</th><th>Unique completers</th><th>Completions</th><th>DAU</th><th>WAU</th><th>MAU</th><th>tPRU</th></tr></thead><tbody>${r.tasks.filter(t=>!r.selected||t.id===r.selected).map(t=>`<tr><td><button data-report-task="${esc(t.id)}">${esc(t.title)}</button><small>${t.active?'Active':'Inactive / historical'}</small></td><td>${esc(t.type)}</td><td>${t.startTracking?adminNumber(t.starters):'—'}</td><td>${adminNumber(t.users)}</td><td>${adminNumber(t.completions)}</td><td>${adminNumber(t.dau)}</td><td>${adminNumber(t.wau)}</td><td>${adminNumber(t.mau)}</td><td>${adminNumber(t.points)}</td></tr>`).join('')}</tbody></table></div></article>`;
   html+=reportTable('Daily breakdown',r.daily,[['day','UTC date'],['users','Unique completers'],['completions','Completions'],['points','tPRU issued']]);
   groups.push(['Task performance',r.tasks.filter(t=>!r.selected||t.id===r.selected).map(t=>({...t,starters:t.startTracking?t.starters:'Not tracked',starts:t.startTracking?t.starts:'Not tracked'}))],['Daily task activity',r.daily],['Unique summary',[s]]);
   if(selected){
    html+=`<article class="card"><div class="section-head"><h2>Who did this task?</h2><select id="task-participants" aria-label="Participant outcome"><option value="completed" ${r.participantType==='completed'?'selected':''}>Completed</option>${selected.startTracking?`<option value="started" ${r.participantType==='started'?'selected':''}>Recorded starts</option>`:''}</select></div><p>${r.memberCount} unique users · Page ${r.page} / ${r.pages} · 50 per page</p><div class="report-table"><table><thead><tr><th>Member</th><th>Actions</th><th>tPRU</th><th>First UTC</th><th>Latest UTC</th></tr></thead><tbody>${r.members.map(m=>`<tr><td><button data-report-member="${esc(m.user_id)}">${esc(m.displayName)}</button><small>${esc(m.username||m.user_id)}</small></td><td>${adminNumber(m.actions)}</td><td>${adminNumber(m.points)}</td><td>${esc(auditDate(m.first_at))}</td><td>${esc(auditDate(m.last_at))}</td></tr>`).join('')||'<tr><td colspan="5">No matching participants in this date range.</td></tr>'}</tbody></table></div><div class="section-head"><button id="task-members-prev" ${r.page<=1?'disabled':''}>Previous</button><button id="task-members-next" ${r.page>=r.pages?'disabled':''}>Next</button></div></article>`;
    groups.push(['Participants — current page only',r.members],['Participant pagination',[{outcome:r.participantType,page:r.page,pages:r.pages,total:r.memberCount}]]);
   }
  }else if(view==='audience'){
   html+=adminStats([['App DAU',r.activity.dau,'Unique app visitors · end date'],['App WAU',r.activity.wau,'Unique app visitors · trailing 7 days'],['App MAU',r.activity.mau,'Unique app visitors · trailing 30 days'],['New members',r.timeline.reduce((n,d)=>n+Number(d.joined),0),'Selected date range'],['Registered members',r.base.total,'Current snapshot'],['Onboarded',r.base.onboarded,'Current snapshot']]);
   html+=reportTable('Daily audience',r.timeline,[['day','UTC date'],['joined','New members'],['active','App visitors'],['newActive','New visitors'],['returning','Returning visitors']])+reportTable('Signup cohort retention',r.retention.map(x=>({...x,percent:x.percent===null?'Not mature':x.percent+'%'})),[['day','Return day'],['eligible','Eligible cohort'],['returned','Returned'],['percent','Retention']]);
   groups.push(['Activity',[r.activity]],['Current audience',[r.base]],['Daily audience',r.timeline],['Retention',r.retention]);
  }else if(view==='rewards'){
   html+=adminStats([['tPRU issued',r.rewards.reduce((n,x)=>n+Number(x.points),0),'All ledger reward sources in range'],['Spin completions',r.spins.total,'Selected range'],['Spin players',r.spins.players,'Unique in range'],['Ad reward sessions',r.ads.sessions,'Server sessions, not impressions']]);
   html+=reportTable('Reward accounting by source',r.rewards,[['type','Source'],['awards','Awards'],['users','Unique users'],['points','tPRU issued']])+reportTable('Spin usage',[r.spins],[['total','Completions'],['players','Unique players'],['free','Free spins'],['adSpins','Ad-unlocked spins'],['fullDays','Five-spin user-days']])+reportTable('Rewarded ad sessions',[r.ads],[['sessions','Created in range'],['completed','Completed by report time'],['used','Used by report time']])+`<p>TON payouts are tracked separately in <button data-report-open="ton-withdrawals">TON withdrawals</button>. Ad sessions are not ad impressions or revenue.</p>`;
   groups.push(['Rewards',r.rewards],['Spins',[r.spins]],['Ad sessions',[r.ads]]);
  }else{
   html+=adminStats([['Qualified referrals',r.referrals.qualified,'Selected date range'],['Referrers',r.referrals.referrers,'Unique qualifying referrers in range'],['Referral bonus tPRU',r.referrals.bonus,'Selected date range'],['Referred members',r.base.referred,'Current total']]);
   html+=reportTable('Top referrers',r.topReferrers,[['name','Member'],['qualified','Qualified referrals']])+'<p>Open Users & activity for individual referral teams. Standard referral qualification and TON Challenge qualification use different rules.</p>';
   groups.push(['Referral growth',[r.referrals]],['Top referrers',r.topReferrers]);
  }
  html+=`<details class="card"><summary>Definitions & data limits</summary>${r.notes.map(n=>`<p>${esc(n)}</p>`).join('')}</details>`;
  panel.innerHTML=html;
  panel.querySelectorAll('[data-report-view]').forEach(b=>b.onclick=()=>{analyticsView=b.dataset.reportView;analyticsPanel();});
  panel.querySelectorAll('[data-report-days]').forEach(b=>b.onclick=()=>{const end=new Date().toISOString().slice(0,10);analyticsRange={from:new Date(Date.parse(end)-(Number(b.dataset.reportDays)-1)*86400000).toISOString().slice(0,10),to:end};analyticsMemberPage=1;analyticsPanel();});
  $('#analytics-range').onsubmit=e=>{e.preventDefault();analyticsRange=formData(e.target);analyticsMemberPage=1;analyticsPanel();};
  $('#analytics-export').onclick=()=>exportAdminCSV(`pruvo-${view}-${r.from}-${r.to}`,[...groups,['Definitions',r.notes.map(note=>({note}))]]);
  panel.querySelectorAll('[data-report-task]').forEach(b=>b.onclick=()=>{analyticsTask=b.dataset.reportTask;analyticsMemberPage=1;analyticsParticipants='completed';analyticsPanel();});
  panel.querySelectorAll('[data-report-member]').forEach(b=>b.onclick=()=>{openAdminSection('users');userDetail(b.dataset.reportMember);});
  panel.querySelectorAll('[data-report-open]').forEach(b=>b.onclick=()=>openAdminSection(b.dataset.reportOpen));
  const filter=$('#task-report-filter');if(filter)filter.onsubmit=e=>{e.preventDefault();analyticsTask=formData(filter).task;analyticsMemberPage=1;analyticsParticipants='completed';analyticsPanel();};
  const participants=$('#task-participants');if(participants)participants.onchange=()=>{analyticsParticipants=participants.value;analyticsMemberPage=1;analyticsPanel();};
  const prev=$('#task-members-prev'),next=$('#task-members-next');if(prev)prev.onclick=()=>{analyticsMemberPage=r.page-1;analyticsPanel();};if(next)next.onclick=()=>{analyticsMemberPage=r.page+1;analyticsPanel();};
 }catch(error){if(request!==analyticsRequest||section!=='analytics'||!panel.isConnected)return;panel.innerHTML=`<p role="alert">${esc(error.message)}</p><button id="retry-analytics">Retry report</button>`;$('#retry-analytics').onclick=analyticsPanel;}
}

function adminPasswordPanel(required=false){
 $('#panel').innerHTML=`<div class="card"><h2>${required?'Replace your temporary password':'Change password'}</h2><p>Use at least 12 characters. Changing your password signs out all other admin sessions.</p><form id="admin-password"><label>Current password<input name="currentPassword" type="password" autocomplete="current-password" required maxlength="128"></label><label>New password<input name="password" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></label><label>Confirm new password<input name="confirm" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></label><button class="primary">Save password</button></form></div>`;
 $('#admin-password').onsubmit=e=>{e.preventDefault();const d=formData(e.target);if(d.password!==d.confirm){status('New passwords do not match.');return;}action(e.submitter,async()=>{await api('admin-password',{currentPassword:d.currentPassword,password:d.password});section='analytics';await refresh();});};
}

let userViewRequest=0,userSearch='';
const auditDate=v=>v?new Date(Number(v)).toISOString().replace('T',' ').replace('.000Z',' UTC'):'—';
async function userList(offset=0){
 const request=++userViewRequest,panel=$('#panel');panel.innerHTML='<p role="status">Loading users…</p>';
 try{const r=await api('users?'+new URLSearchParams({q:userSearch,offset}));if(request!==userViewRequest||section!=='users'||!panel.isConnected)return;
 panel.innerHTML=`<h2>User activity</h2><form id="user-search" class="grid"><label>Search username, email, name, Telegram ID or User ID<input name="q" value="${esc(userSearch)}" maxlength="100"></label><button>Search</button></form><p>Telegram accounts only. Open a user to review private activity.</p>${r.users.map(u=>`<article class="card"><div class="section-head"><div><h3>${esc(memberName(u))}</h3><p>Username: ${memberUsername(u)?'@'+esc(memberUsername(u)):'Not set'}<br>Email: ${esc(u.email||'Not provided')}</p><small>${esc(u.publicId||u.id)} · Telegram ${esc(u.telegramId)}</small></div><button data-user-history="${esc(u.id)}">View history</button></div><div class="user-team-summary"><span><b>${u.team.total}</b> referrals</span><span><b>${u.team.active}</b> active · 24h</span><span><b>${u.team.inactive}</b> inactive</span><span><b>${u.team.qualified}</b> qualified</span></div><p>Joined ${auditDate(u.joined)} · Last active ${auditDate(u.lastSeen)} · ${u.onboarded?'Onboarded':'Onboarding pending'}</p></article>`).join('')||'<p>No matching users.</p>'}<div class="section-head">${offset?'<button id="users-prev">Previous</button>':''}${r.nextOffset!==null?'<button id="users-next">Next</button>':''}</div>`;
 $('#user-search').onsubmit=e=>{e.preventDefault();userSearch=formData(e.target).q;userList();};document.querySelectorAll('[data-user-history]').forEach(b=>b.onclick=()=>userDetail(b.dataset.userHistory));if($('#users-prev'))$('#users-prev').onclick=()=>userList(Math.max(0,offset-50));if($('#users-next'))$('#users-next').onclick=()=>userList(r.nextOffset);
 }catch(e){if(request===userViewRequest&&panel.isConnected)panel.innerHTML=`<p role="alert">${esc(e.message)}</p><button id="user-retry">Retry</button>`;if($('#user-retry'))$('#user-retry').onclick=()=>userList(offset);}
}
async function userDetail(id,offset=0,until='',range={}){
 const request=++userViewRequest,panel=$('#panel');panel.innerHTML='<p role="status">Loading user history…</p>';
 try{const r=await api('user-history?'+new URLSearchParams({id,offset,...range,...(until?{until}:{})}));if(request!==userViewRequest||section!=='users'||!panel.isConnected)return;
 const table=(heads,rows)=>`<div class="report-table"><table><thead><tr>${heads.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(v=>`<td>${esc(v??'—')}</td>`).join('')}</tr>`).join('')||`<tr><td colspan="${heads.length}">No records available.</td></tr>`}</tbody></table></div>`;
 const u=r.user;
 panel.innerHTML=`<button id="back-users">← Users</button><h2>${esc(memberName(u))}</h2>${r.snapshot?adminStats([['Current tPRU balance',r.snapshot.points],['Spins today',r.snapshot.spinsToday],['Spin tPRU today',r.snapshot.spinPointsToday],['Social tasks completed',r.snapshot.socialCompleted]])+`<p>Today’s check-in: ${r.snapshot.dailyClaimed?'Claimed':'Pending'} · Current snapshot, independent of history dates.</p>`:''}<form id="history-dates" class="grid"><label>From (UTC)<input type="date" name="from" value="${r.from}" required></label><label>To (UTC)<input type="date" name="to" value="${r.to}" required></label><button>Apply dates</button></form><p>Activity, IPs and rewards: ${r.from} — ${r.to}. Account details show the current profile.</p><div id="user-team-panel"></div><details class="card"><summary>Account details</summary>${table(['Field','Value'],[['User ID',u.publicId||u.id],['Telegram ID',u.telegramId],['Full name',u.fullName],['Email',u.email],['Twitter',u.twitter],['Joined',auditDate(u.joined)],['Last active',auditDate(u.lastSeen)],['Profile completed',auditDate(u.onboarded)],['Referrer ID',u.referrerId],['Wallet',r.wallet?.address],['Wallet verified',auditDate(r.wallet?.verifiedAt)]])}</details><article class="card"><h3>Rewards issued</h3>${table(['Source','Awards','tPRU'],r.rewards.map(x=>[x.type,x.awards,x.points]))}</article><article class="card"><h3>Recent IP addresses</h3><p>Latest 50 distinct IPs within ${r.retentionDays} days. Device categories are inferred, not verified.</p>${table(['IP address','First recorded','Last recorded','Requests'],r.ips.map(x=>[x.ip,auditDate(x.firstSeen),auditDate(x.lastSeen),x.requests]))}</article><article class="card"><h3>Activity history</h3><p>${esc(r.notes)}</p>${table(['Time (UTC)','Category','Action','HTTP / state','IP','Device','tPRU awarded'],r.history.map(x=>[auditDate(x.created_at),x.category,x.action,x.status===102?'In progress / incomplete':x.status,x.ip,x.device||'—',x.points||'—']))}<div class="section-head">${offset?'<button id="history-prev">Previous</button>':''}${r.nextOffset!==null?'<button id="history-next">Next 50 records</button>':''}</div></article>`;
 renderUserTeam(id);$('#history-dates').onsubmit=e=>{e.preventDefault();userDetail(id,0,'',formData(e.target));};$('#back-users').onclick=()=>userList();if($('#history-prev'))$('#history-prev').onclick=()=>userDetail(id,Math.max(0,offset-50),r.until,{from:r.from,to:r.to});if($('#history-next'))$('#history-next').onclick=()=>userDetail(id,r.nextOffset,r.until,{from:r.from,to:r.to});
 }catch(e){if(request===userViewRequest&&panel.isConnected){panel.innerHTML=`<p role="alert">${esc(e.message)}</p><button id="back-users">← Users</button>`;$('#back-users').onclick=()=>userList();}}
}

function adminAuditPanel(){
 const today=new Date().toISOString().slice(0,10);
 $('#panel').innerHTML=`<h2>Admin operations</h2><form id="audit-dates" class="grid"><label>From (UTC)<input type="date" name="from" value="${today}" required></label><label>To (UTC)<input type="date" name="to" value="${today}" required></label><button>Apply dates</button></form><p>Filters the recent operations loaded in this dashboard.</p><div id="audit-rows"></div>`;
 const show=()=>{const f=$('#audit-dates'),from=Date.parse(f.elements.from.value),end=Date.parse(f.elements.to.value)+86400000;if(from>=end){status('Choose a valid date range.');return;}$('#audit-rows').innerHTML=data.audit.filter(a=>a.created_at>=from&&a.created_at<end).map(a=>`<div class="card"><b>${esc(a.action)}</b><small>${esc(a.target)} · ${auditDate(a.created_at)}</small></div>`).join('')||'<p class="empty">No recorded operations in this date range.</p>';};
 $('#audit-dates').onsubmit=e=>{e.preventDefault();show();};show();
}

async function renderUserTeam(id,filter='all',offset=0){
 const panel=$('#user-team-panel');if(!panel)return;panel.innerHTML='<p role="status">Loading referral team…</p>';
 const marker=Symbol();panel._request=marker;
 try{const r=await api('user-team?'+new URLSearchParams({id,filter,offset}));if(!panel.isConnected||panel._request!==marker)return;
 const c=r.counts;
 panel.innerHTML=`<h3>Referral overview</h3><p>All-time team totals · Active means a visit or signup in the last 24 hours.</p><div class="stats report-stats">${[['Total referrals',c.total],['Active · 24h',c.active],['Inactive',c.inactive],['Qualified',c.qualified],['Pending',c.pending],['Referral bonus tPRU',r.earnings.bonus],['Earning share tPRU',r.earnings.share],['Daily team spin bonus tPRU',r.earnings.spin_bonus||0]].map(([label,value])=>`<div class="stat"><span>${label}</span><strong>${Number(value).toLocaleString('en-US')}</strong></div>`).join('')}</div><div class="section-head"><h3>Referred members</h3><div>${['all','active','inactive'].map(f=>`<button data-team-filter="${f}" aria-pressed="${f===filter}">${f[0].toUpperCase()+f.slice(1)}</button>`).join('')}</div></div>${r.members.map(m=>`<article class="card"><div class="section-head"><div><h3>${esc(memberName(m))}</h3><small>${esc(memberName(m))} · ${esc(m.publicId||m.id)}</small></div><span class="pill">${m.active?'Active':'Inactive'}</span></div><p>${m.qualifiedAt?'Qualified':'Pending profile completion'} · Joined ${auditDate(m.joined)}<br>Last activity ${auditDate(m.lastSeen)}</p><button data-team-member="${esc(m.id)}">Open user dashboard</button></article>`).join('')||'<p>No members match this filter.</p>'}<div class="section-head">${offset?'<button id="team-prev">Previous</button>':''}${r.nextOffset!==null?'<button id="team-next">Next members</button>':''}</div>`;
 panel.querySelectorAll('[data-team-filter]').forEach(b=>b.onclick=()=>renderUserTeam(id,b.dataset.teamFilter));panel.querySelectorAll('[data-team-member]').forEach(b=>b.onclick=()=>userDetail(b.dataset.teamMember));if($('#team-prev'))$('#team-prev').onclick=()=>renderUserTeam(id,filter,Math.max(0,offset-30));if($('#team-next'))$('#team-next').onclick=()=>renderUserTeam(id,filter,r.nextOffset);
 }catch(e){if(panel.isConnected&&panel._request===marker)panel.innerHTML=`<p role="alert">${esc(e.message)}</p>`;}
}


async function broadcastPanel(){
 const panel=$('#panel');panel.innerHTML='<p role="status">Loading broadcast…</p>';
 try{
 const report=await api('broadcasts');if(!panel.isConnected)return;
 panel.innerHTML=`<h2>Send a custom broadcast</h2><p><b>${report.eligible}</b> Telegram recipients · <b>${report.unknown||0}</b> permission not yet recorded · <b>${report.unavailable}</b> updates paused or bot blocked.</p><p>Includes saved Telegram app users and bot subscribers. Users with unknown permission are included in send attempts; Telegram may reject delivery. Paused updates are respected.</p>${!report.enabled?'<p role="alert">Configure the Telegram bot before sending.</p>':''}<form id="broadcast-form" class="card"><label>Attach image (optional)<input type="file" name="photo" accept="image/jpeg,image/png"></label><small>JPG or PNG, up to 2 MB. One image per broadcast.</small><button type="button" id="broadcast-remove-photo" hidden>Remove image</button><p id="broadcast-photo-status" role="status"></p><label>Your message<textarea name="message" maxlength="4000" rows="8" required></textarea></label><small id="broadcast-count">0 / 4000 characters</small><h3>Message preview</h3><img id="broadcast-photo-preview" alt="Broadcast image preview" hidden style="max-width:100%;max-height:360px;object-fit:contain"><p id="broadcast-preview" style="white-space:pre-wrap;overflow-wrap:anywhere">Your message appears here.</p><small>An Open PRUVO button will be included.</small><label><input type="checkbox" name="confirmed" required> Send this message to all listed Telegram recipients.</label><button type="submit" class="primary" ${!report.enabled||!report.eligible?'disabled':''}>Send broadcast</button></form><h3>Delivery history</h3><p>Keep this Broadcast tab open to process the queue (up to 20 messages per batch, every 15 seconds). Reopen it to resume. Sent means accepted by Telegram, not read by the user.</p><div id="broadcast-history"></div>`;
 const history=r=>{if(!panel.isConnected)return;$('#broadcast-history').innerHTML=r.history.map(b=>`<article class="card"><small>${esc(new Date(b.created_at).toLocaleString('en-GB',{timeZone:'UTC',timeZoneName:'short'}))}${b.has_photo?' · Photo broadcast':''}</small><p style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(b.body)}</p><p>Total: ${b.total} · Sent: ${b.sent} · Pending: ${b.pending} · Failed: ${b.failed} · Skipped: ${b.skipped}</p>${(b.errors||[]).map(e=>`<p>${esc(e.code)} · ${esc(e.reason)} — ${e.count}</p>`).join('')}<button type="button" data-broadcast-remaining="${esc(b.id)}">Send this message to remaining app users</button> <button type="button" data-broadcast-retry="${esc(b.id)}">Retry failed / skipped recipients</button></article>`).join('')||'<p>No broadcasts yet.</p>';};history(report);
 $('#broadcast-history').onclick=async e=>{const button=e.target.closest('[data-broadcast-remaining],[data-broadcast-retry]');if(!button||pending)return;const retry=!!button.dataset.broadcastRetry;if(!confirm(retry?'Retry failed and skipped recipients? Sent users and accounts with updates disabled are excluded.':'Add app users missing from this broadcast? Previously sent recipients will not be sent again.'))return;pending=true;button.disabled=true;try{button.dataset.requestKey ||= crypto.randomUUID();const r=await api(retry?'broadcast-retry':'broadcast-remaining',{id:button.dataset.broadcastRetry||button.dataset.broadcastRemaining,requestKey:button.dataset.requestKey});status((retry?r.queued+' recipients queued for retry.':r.added+' remaining recipients added.')+' Previously sent recipients are unchanged.');await pump();}catch(error){status(error.message);}finally{pending=false;if(button.isConnected)button.disabled=false;}};
 const f=$('#broadcast-form');let requestKey=crypto.randomUUID(),lockedMessage=null,photo=null,readingPhoto=false,photoVersion=0;
 const photoPreview=$('#broadcast-photo-preview'),removePhoto=$('#broadcast-remove-photo'),photoStatus=$('#broadcast-photo-status');
 const updatePreview=()=>{const limit=photo?1024:4000;f.elements.message.maxLength=limit;f.elements.message.required=!photo;f.elements.message.setCustomValidity(f.elements.message.value.trim().length>limit?'Photo captions must be at most 1,024 characters.':'');$('#broadcast-preview').textContent=f.elements.message.value||'Your message appears here.';$('#broadcast-count').textContent=f.elements.message.value.length+' / '+limit+' characters';f.elements.confirmed.checked=false;photoPreview.hidden=!photo;removePhoto.hidden=!photo;if(photo)photoPreview.src=photo;else photoPreview.removeAttribute('src');};
 f.elements.message.oninput=updatePreview;
 removePhoto.onclick=()=>{photoVersion++;photo=null;readingPhoto=false;f.elements.photo.value='';photoStatus.textContent='';updatePreview();};
 f.elements.photo.onchange=async()=>{
 const version=++photoVersion,file=f.elements.photo.files[0];photo=null;readingPhoto=!!file;photoStatus.textContent=file?'Loading image…':'';updatePreview();if(!file)return;
 try{
 if(!['image/jpeg','image/png'].includes(file.type)||file.size>2*1024*1024)throw Error('Choose a JPG or PNG image up to 2 MB.');
 const value=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('Image could not be read.'));reader.readAsDataURL(file);});
 const img=new Image();await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error('This image could not be opened.'));img.src=value;});
 if(img.naturalWidth+img.naturalHeight>10000||Math.max(img.naturalWidth/img.naturalHeight,img.naturalHeight/img.naturalWidth)>20)throw Error('Image dimensions are too large or too narrow. Choose a standard photo.');
 if(version!==photoVersion)return;photo=value;photoStatus.textContent=file.name+' · Image ready';
 }catch(error){if(version!==photoVersion)return;f.elements.photo.value='';photoStatus.textContent=error.message;}finally{if(version===photoVersion){readingPhoto=false;updatePreview();}}
 };
 f.onsubmit=async e=>{e.preventDefault();if(pending)return;if(readingPhoto){status('Wait for the image preview to finish loading.');return;}if(!f.elements.confirmed.checked){status('Confirm the broadcast recipients first.');return;}if(!f.reportValidity())return;
 const message=f.elements.message.value.trim(),content=JSON.stringify({message,photo});if(lockedMessage!==null&&lockedMessage!==content)requestKey=crypto.randomUUID();lockedMessage=content;
 const button=f.querySelector('button[type="submit"]');pending=true;button.disabled=true;
 try{await api('broadcasts',{message,photo,requestKey});requestKey=crypto.randomUUID();lockedMessage=null;photoVersion++;photo=null;f.reset();photoStatus.textContent='';updatePreview();status('Broadcast queued. Keep this tab open while messages are sent.');await pump();}catch(error){status(error.name==='TimeoutError'?'Upload confirmation timed out. The broadcast may already be queued. Keep this tab open and check delivery history before sending again.':error.message);}finally{pending=false;if(button.isConnected)button.disabled=false;}};
 let pumping=false;
 const pump=async()=>{if(pumping||!panel.isConnected||data?.role!=='admin')return;pumping=true;try{const r=await api('broadcast-process',{});history(r);const latest=r.history[0];if(latest&&panel.isConnected)status('Latest broadcast — Sent: '+latest.sent+' · Pending: '+latest.pending+' · Failed: '+latest.failed+' · Skipped: '+latest.skipped+(latest.pending?' · Keep this tab open.':''));}catch(error){if(panel.isConnected)status(error.name==='TimeoutError'?'Delivery status check timed out. The queue will resume automatically; do not create the same broadcast again.':error.message);}finally{pumping=false;}};
 const tick=async()=>{if(!panel.isConnected)return;if(report.enabled)await pump();if(panel.isConnected)setTimeout(tick,15000);};
 setTimeout(tick,1000);
 }catch(error){if(panel.isConnected)panel.innerHTML=`<p role="alert">${esc(error.message)}</p>`;}
}

async function christmasPanel(){
 const panel=$('#panel');
 panel.innerHTML='<p>Loading Christmas…</p>';
 try{
  const {rows,history,joined,boxes,url,settings:s,revision,tasks}=await api('christmas');
  if(!panel.isConnected||section!=='christmas')return;
  const date=t=>new Date(t).toISOString().slice(0,10);
  const toggle=(key,label)=>`<label>${label}<select name="${key}"><option value="yes" ${s[key]?'selected':''}>Enabled</option><option value="no" ${s[key]?'':'selected'}>Disabled</option></select></label>`;
  const labels={cycle:'Streak box · TON',bonus:'Partner box · TON',friend:'Referral box · tPRU'};
  const amounts=Object.entries(s.odds).map(([kind,tiers])=>`<h3>${labels[kind]}</h3>
   ${tiers.map(([n,p],i)=>`<div class="grid">
    <label>Amount ${i+1}<input required type="number" min="${kind==='friend'?1:'0.000000001'}" step="${kind==='friend'?1:'0.000000001'}" name="${kind}${i}n" value="${n}"></label>
    <label>Chance (%)<input required type="number" min="0.1" max="100" step="0.1" name="${kind}${i}p" value="${p}"></label>
   </div>`).join('')}`).join('');
  panel.innerHTML=`<h2>Christmas Challenge</h2>
   ${adminStats([['Registered',joined],['Under review',rows.length],['Boxes issued',boxes.reduce((n,b)=>n+b.issued,0)],['Opened',boxes.reduce((n,b)=>n+b.opened,0)]])}
   <form id="winter-settings">
    <article class="card"><h3>Campaign</h3>
     <div class="grid"><label>Challenge title<input name="title" required maxlength="46" value="${esc(s.title)}"></label>${toggle('registration','New registrations')}</div>
     <label>Announcement on the challenge page<textarea name="notice" maxlength="240" placeholder="Optional update for participants">${esc(s.notice)}</textarea></label>
     <div class="grid"><label>Start date · 00:00 UTC<input name="start" type="date" value="${date(s.start)}" required></label>
     <label>Last day · through 23:59 UTC<input name="end" type="date" value="${date(s.end-1)}" required></label></div>
     <p>Changes apply to all participants. Unfinished streaks are recalculated from recorded activity. Issued boxes and credited rewards keep their original amounts.</p>
    </article>
    <article class="card"><h3>Daily goals</h3><p>One check-in and one social task per UTC day. Any completed social task counts.</p>
     <div class="grid"><label>Consecutive days<input required name="days" type="number" min="1" max="7" value="${s.days}"></label>
     <label>Spins per day<input required name="spins" type="number" min="1" max="5" value="${s.spins}"></label>
     ${toggle('repeat','Repeat cycles')}${toggle('referrals','Referral boxes')}</div>
     <label>Featured social task<select name="featured"><option value="">Rotate active tasks daily</option>${tasks.map(t=>`<option value="${esc(t.id)}" ${s.featured===t.id?'selected':''}>${esc(t.title)}</option>`).join('')}</select></label>
    </article>
    <article class="card"><h3>Partner verification</h3>
     <label>Box title<input name="bonusTitle" required maxlength="48" value="${esc(s.bonusTitle)}"></label>
     <label>Partner signup link<input type="url" name="url" value="${esc(url)}" placeholder="https://"></label>
     <p>Leave blank to disable new invite-code submissions. Existing reviews remain available.</p>
     <label>Instructions for participants<textarea name="instructions" required maxlength="400">${esc(s.instructions)}</textarea></label>
    </article>
    <details class="card"><summary>Reward amounts and chances</summary>
     <p>Enter amounts in increasing order. Chances must total 100% per box. Changes are checked against the private reward budget.</p>${amounts}
    </details>
    <button type="submit">Save Christmas settings</button>
   </form>
   <article class="card"><h3>Invite codes · ${rows.length} under review</h3>
    <p>Verify signup and KYC before approval. Approval issues one bonus box.</p>
    ${rows.map((r,i)=>`<div class="card"><strong>@${esc(r.username)}</strong> · <code>${esc(r.original_code)}</code>
     <p>${new Date(r.submitted).toUTCString()}</p><button data-row="${i}" value="approved">Approve</button> <button data-row="${i}" value="rejected">Reject</button></div>`).join('')}
   </article>
   ${reportTable('Latest review per participant',history.map(r=>({...r,reviewed:new Date(r.reviewed).toUTCString()})),[['username','Username'],['review','Decision'],['reviewed','Reviewed UTC']])}`;
  const form=$('#winter-settings');
  let dirty=false;
  form.addEventListener('input',()=>{dirty=true;});
  form.addEventListener('invalid',()=>{form.querySelector('details').open=true;},true);
  form.onsubmit=e=>{
   e.preventDefault();
   const val=k=>form.elements.namedItem(k).value;
   const settings={...s};
   for(const key of ['title','notice','bonusTitle','instructions','featured'])settings[key]=val(key);
   for(const key of ['registration','repeat','referrals'])settings[key]=val(key)==='yes';
   for(const key of ['days','spins'])settings[key]=Number(val(key));
   settings.start=Date.parse(val('start')+'T00:00:00Z');
   settings.end=Date.parse(val('end')+'T00:00:00Z')+86400000;
   settings.odds=Object.fromEntries(Object.entries(s.odds).map(([k,tiers])=>[k,tiers.map((_,i)=>[Number(val(k+i+'n')),Number(val(k+i+'p'))])]));
   action(form.querySelector('button'),async()=>{
    await api('christmas',{settings,revision,url:val('url')});
    if(panel.isConnected)await christmasPanel();
   });
  };
  for(const b of panel.querySelectorAll('[data-row]'))b.onclick=()=>{
   if(dirty){status('Save Christmas settings before reviewing codes.');return;}
   const {uid,submitted,username}=rows[b.dataset.row];
   if(b.value==='approved'&&!confirm('Confirm verified signup and KYC for @'+username+' and award the bonus box?'))return;
   action(b,async()=>{
    await api('christmas',{uid,submitted,review:b.value});
    if(panel.isConnected)await christmasPanel();
   });
  };
 }catch(e){if(panel.isConnected)panel.textContent='Christmas · '+e.message;}
}

async function challengePanel(page=1,submissionsPage=1){
 const panel=$('#panel');panel.innerHTML='<p>Loading challenge…</p>';
 try{const c=await api('challenge?'+new URLSearchParams({page,submissionsPage}));if(!panel.isConnected||section!=='challenge')return;
 panel.innerHTML=`<h2>Pruvo Challenge</h2><article class="card"><p>30 November 2026, 00:00 UTC – 10 December 2026, 18:30 UTC · 1 TON per participant · 10,000 places</p><p>Withdrawals require Admin approval, treasury wallet signing and on-chain confirmation. Track actual payment status in TON withdrawals.</p><p>Requirements: 7 check-in days, 7 days with 5 spins, 5 referrals and 3 qualified friends. Each qualified friend needs 3 check-in days, 10 spins and verified Partner signup.</p></article><form id="challenge-partner-settings" class="card"><h3>Partner signup task</h3><p>Admin can update the task name and HTTPS link even after submissions begin. Existing signup reviews and qualification records stay unchanged. Verify signup against the Partner’s actual registration records; a code submission is not proof.</p>${field('title','Partner name','text',c.partner?.title||'')}${field('url','Partner signup URL','url',c.partner?.url||'')}<button>Save task changes</button></form><h3>Signup verification · ${c.submissionCount} submissions</h3><div class="section-head"><button id="submissions-prev" ${c.submissionPage<=1?'disabled':''}>Previous reviews</button><span>Page ${c.submissionPage} / ${c.submissionPages}</span><button id="submissions-next" ${c.submissionPage>=c.submissionPages?'disabled':''}>Next reviews</button></div>${c.submissions.map(r=>`<article class="card"><h3>${esc(memberName(r))}</h3><p>Code: ${esc(r.code)} · ${esc(r.status)}</p>${r.status==='pending'?`<form data-challenge-review="${esc(r.user_id)}"><label>Result<select name="status"><option value="verified">Verified signup</option><option value="rejected">Rejected</option></select></label>${field('note','Evidence reference / review reason')}<button>Save verification</button></form>`:''}</article>`).join('')||'<p>No Partner codes submitted yet.</p>'}<h3>Joined participants · ${c.participantCount}</h3><section class="card" id="challenge-participants"><p>Actual challenge enrollment · Times in UTC</p>${c.participants.map(u=>`<article><h4>${esc(memberName(u))}</h4><button data-participant="${esc(u.user_id)}">View progress ↗</button><p>User ID: ${esc(u.user_id)}<br>Joined: ${auditDate(u.joined_at)}<br>Partner signup: ${esc(u.partner_status||'Not submitted')}</p></article>`).join('')||'<p>No participants have joined yet.</p>'}<p>Page ${c.participantPage} of ${c.participantPages}</p><button id="challenge-prev" ${c.participantPage<=1?'disabled':''}>Previous</button> <button id="challenge-next" ${c.participantPage>=c.participantPages?'disabled':''}>Next</button></section><h3>Registered interest · ${c.interestCount}</h3><details class="card"><summary>Latest registrations</summary>${c.interestedUsers.map(u=>`<p>${esc(memberName(u))} · ${auditDate(u.created_at)}</p>`).join('')||'<p>No registrations yet.</p>'}</details>`;
 panel.querySelectorAll('[data-participant]').forEach(b=>b.onclick=()=>challengeMember(b.dataset.participant));
 $('#submissions-prev').onclick=()=>challengePanel(c.participantPage,c.submissionPage-1);
 $('#submissions-next').onclick=()=>challengePanel(c.participantPage,c.submissionPage+1);
 $('#challenge-prev').onclick=()=>challengePanel(c.participantPage-1,c.submissionPage);
 $('#challenge-next').onclick=()=>challengePanel(c.participantPage+1,c.submissionPage);
 $('#challenge-partner-settings').onsubmit=e=>{e.preventDefault();const f=e.currentTarget;action(f.querySelector('button'),async()=>{await api('challenge-partner',formData(f));await challengePanel();status('Task name and link saved. Existing signup records are unchanged.');});};
 panel.querySelectorAll('[data-challenge-review]').forEach(f=>f.onsubmit=e=>{e.preventDefault();action(f.querySelector('button'),async()=>{await api('challenge-review',{...formData(f),userId:f.dataset.challengeReview});await challengePanel();});});
 }catch(e){if(panel.isConnected)panel.textContent=e.message;}
}

const adminSections=[['overview','Overview','01'],['analytics','Reports & exports','02'],['users','Users & activity','03'],['social-tasks','Social tasks','04'],['campaigns','Partner campaigns','05'],['challenge','TON challenge','06'],['christmas','Christmas','06B'],['reward-settings','Reward rules','07'],['rewards','Redemptions','08'],['ton-withdrawals','TON withdrawals','09'],['brands','Brand access','10'],['delivery','Delivery & health','11'],['broadcast','Broadcasts','12'],['reminders','Reminders','13'],['audit','Admin audit','14'],['security','Security','15']];
function openAdminSection(next){section=next;render();}
function renderAdminShell(){
 const current=adminSections.find(x=>x[0]===section)||adminSections[0];
 $('#workspace').innerHTML=`<aside class="admin-sidebar"><div class="admin-side-brand"><img src="/pruvo-home-symbol.png" alt=""><div>PRUVO<small>OPERATIONS</small></div></div><nav aria-label="Admin sections">${adminSections.filter(([id])=>id!=='ton-withdrawals'||data.withdrawalPilot).map(([id,label,n])=>`<button data-section="${id}" aria-pressed="${section===id}"><span>${n}</span>${label}</button>`).join('')}</nav><small class="admin-side-note">Mini App control centre<br>All reporting times in UTC</small></aside><div class="admin-content"><div class="admin-topbar"><div><p class="eyebrow">PRUVO / MINI APP</p><h1>${current[1]}</h1></div><button id="refresh">↻ Refresh</button></div><div id="panel"></div></div>`;
 $('#refresh').onclick=()=>refresh().catch(e=>status(e.message));
 document.querySelectorAll('[data-section]').forEach(b=>b.onclick=()=>openAdminSection(b.dataset.section));
 if(['overview','delivery'].includes(section))operationsPanel();
 else if(section==='ton-withdrawals')tonWithdrawalsPanel();else if(section==='social-tasks')socialTasksPanel();else if(section==='reminders')remindersPanel();else if(section==='christmas')christmasPanel();else if(section==='challenge')challengePanel();else if(section==='users')userList();else if(section==='broadcast')broadcastPanel();else if(section==='analytics')analyticsPanel();else if(section==='campaigns')campaigns(true);else if(section==='reward-settings')earningSettings();else if(section==='rewards')rewards();else if(section==='brands')brands();else if(section==='audit')adminAuditPanel();else if(section==='security')adminPasswordPanel();
}
function reportTable(title,rows,columns){return `<article class="card"><h2>${esc(title)}</h2><div class="report-table"><table><thead><tr>${columns.map(([k,label])=>`<th>${esc(label)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${columns.map(([key])=>`<td>${esc(row[key]??'—')}</td>`).join('')}</tr>`).join('')||`<tr><td colspan="${columns.length}">No recorded activity.</td></tr>`}</tbody></table></div></article>`;}
const adminNumber=value=>Number(value||0).toLocaleString('en-US');
const adminStats=rows=>`<div class="stats report-stats">${rows.map(([label,value,note])=>`<div class="stat"><span>${esc(label)}</span><strong>${adminNumber(value)}</strong>${note?`<small>${esc(note)}</small>`:''}</div>`).join('')}</div>`;
function exportAdminCSV(name,groups){
 const cell=v=>'"'+String(v??'').replace(/^[=+@\-]/,"'$&").replaceAll('"','""')+'"';
 const lines=[];for(const [title,rows] of groups){lines.push([title]);if(rows.length){const keys=Object.keys(rows[0]);lines.push(keys,...rows.map(row=>keys.map(k=>row[k]??'')));}lines.push([]);}
 const url=URL.createObjectURL(new Blob(['\uFEFF'+lines.map(row=>row.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=name+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
let operationsRequest=0,operationsDays=7;
async function operationsPanel(){
 const request=++operationsRequest,view=section,panel=$('#panel');panel.innerHTML='<p role="status">Loading recorded activity…</p>';
 const to=new Date().toISOString().slice(0,10),from=new Date(Date.parse(to)-(operationsDays-1)*86400000).toISOString().slice(0,10);
 const results=await Promise.allSettled([api('analytics?'+new URLSearchParams({from,to})),api('operations')]);
 if(request!==operationsRequest||section!==view||!panel.isConnected||data?.role!=='admin')return;
 const a=results[0].status==='fulfilled'?results[0].value:null,o=results[1].status==='fulfilled'?results[1].value:null;
 const errors=results.flatMap((r,i)=>r.status==='rejected'?[`${i?'Operations':'Analytics'} unavailable: ${r.reason.message}`]:[]);
 let content=`<div class="admin-report-controls"><div class="admin-period">${[1,7,30,90].map(d=>`<button data-days="${d}" aria-pressed="${d===operationsDays}">${d===1?'Today':d+' days'}</button>`).join('')}</div><button id="operations-export">↓ Export this view</button></div><p class="admin-freshness">Activity: ${from} – ${to} UTC · Analytics cached up to 60 seconds.${o?' Snapshot: '+auditDate(o.generatedAt):''}</p>${errors.map(e=>`<p role="alert" class="admin-alert">${esc(e)}</p>`).join('')}`;
 const groups=[['Report',[{section:view,from,to,timezone:'UTC',analyticsAt:a?auditDate(a.generatedAt):'unavailable',snapshotAt:o?auditDate(o.generatedAt):'unavailable'}]]];
 if(view==='overview'){
  if(a){const issued=a.rewards.reduce((n,r)=>n+Number(r.points),0);content+=adminStats([['Telegram users',a.base.total,'Current total'],['Active today',a.activity.dau,'Unique recorded visitors'],['New users',a.timeline.reduce((n,r)=>n+Number(r.joined),0),'Selected period'],['tPRU issued',issued,'Selected period'],['Spins completed',a.spins.total,'Selected period'],['Qualified referrals',a.referrals.qualified,'Profile qualification']]);
   const max=Math.max(1,...a.timeline.map(r=>Number(r.active)));
   content+=`<article class="card"><div class="section-head"><div><p class="eyebrow">COMMUNITY MOMENTUM</p><h2>Daily active users</h2></div><button data-open="analytics">Full report ↗</button></div><div class="activity-chart">${a.timeline.map(r=>`<div title="${r.day}: ${r.active} active"><span style="height:${Math.max(1,Number(r.active)/max*100)}%"></span></div>`).join('')}</div><small>${from} — ${to} UTC · Activity from recorded visits</small></article>`;
   groups.push(['Daily activity',a.timeline],['Rewards',a.rewards]);
  }
  if(o){content+=`<div class="admin-two-col"><article class="card"><p class="eyebrow">PRUVO CHALLENGE</p><h2>${adminNumber(o.challenge.joined)} participants</h2><progress max="${o.challenge.pool}" value="${o.challenge.joined}"></progress><p>${adminNumber(o.challenge.remaining)} places remaining · ${adminNumber(o.challenge.pool)} total</p><button data-open="challenge">Track qualification ↗</button></article><article class="card"><p class="eyebrow">NEEDS ATTENTION</p><div class="admin-attention"><span>Partner reviews</span><b>${adminNumber(o.challenge.partner.find(r=>r.status==='pending')?.count)}</b></div><div class="admin-attention"><span>Broadcasts failed · all time</span><b>${adminNumber(o.broadcasts.find(r=>r.status==='failed')?.count)}</b></div><div class="admin-attention"><span>Delivery blocked</span><b>${adminNumber(o.notifications.blocked)}</b></div><button data-open="delivery">Review delivery & health ↗</button></article></div><article class="card"><div class="section-head"><h2>Latest members</h2><button data-open="users">All users ↗</button></div>${o.latest.map(u=>`<div class="admin-member-row"><div><strong>${esc(memberName(u))}</strong><small>${auditDate(u.joined)} · ${u.onboarded?'Onboarded':'Profile pending'}</small></div><button data-member="${esc(u.id)}">View ↗</button></div>`).join('')||'<p>No members yet.</p>'}</article>`;groups.push(['Latest members',o.latest],['Challenge',[{joined:o.challenge.joined,remaining:o.challenge.remaining}]]);}
 }
 if(view==='delivery'&&o){content+=adminStats([['Updates enabled',o.notifications.enabled,'Current preference'],['Updates off',o.notifications.optedOut,'Current preference'],['Delivery blocked',o.notifications.blocked,'Separate from preference'],['Recorded errors today',o.errors.reduce((n,r)=>n+Number(r.count),0),'Top 30 endpoint/status groups']])+`<article class="card"><h2>Delivery controls</h2><p>Review exact failure reasons and retry eligible recipients in Broadcasts. Update preferences do not guarantee Telegram can deliver a message.</p><button data-open="broadcast">Open broadcast delivery ↗</button></article>`+reportTable('Broadcast recipient deliveries · all time',o.broadcasts,[['status','Status'],['count','Deliveries']])+reportTable('Notifications & reminders · retained queue',o.outbox,[['status','Status'],['count','Messages']])+reportTable('Recorded request failures · today UTC',o.errors.map(e=>({...e,lastSeen:auditDate(e.lastSeen)})),[['action','Endpoint'],['status','HTTP'],['count','Requests'],['lastSeen','Latest UTC']]);groups.push(['Subscriptions',[o.notifications]],['Broadcast deliveries',o.broadcasts],['Notification queue',o.outbox],['Recorded errors',o.errors]);}
 content+=`<details class="card"><summary>Data coverage & definitions</summary>${[...(a?.notes||[]),...(o?.notes||[])].map(n=>`<p>${esc(n)}</p>`).join('')}</details>`;
 panel.innerHTML=content;
 panel.querySelectorAll('[data-days]').forEach(b=>b.onclick=()=>{operationsDays=Number(b.dataset.days);operationsPanel();});panel.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>openAdminSection(b.dataset.open));panel.querySelectorAll('[data-member]').forEach(b=>b.onclick=()=>{openAdminSection('users');userDetail(b.dataset.member);});$('#operations-export').onclick=()=>exportAdminCSV(`pruvo-${view}-${from}-${to}`,groups);
}
let challengeMemberRequest=0;
async function challengeMember(id){
 const request=++challengeMemberRequest,panel=$('#panel');panel.innerHTML='<p>Loading participant progress…</p>';
 try{const c=await api('challenge-member?'+new URLSearchParams({id}));if(request!==challengeMemberRequest||section!=='challenge'||!panel.isConnected)return;
 const p=c.progress,steps=[['Check-in days',p.checkins,7],['Full spin days',p.spinDays,7],['Referrals',p.referrals,5],['Qualified friends',p.qualified,3]];
 panel.innerHTML=`<div class="section-head"><button id="back-challenge">← Participants</button><button id="participant-history">User activity ↗</button></div><article class="card"><p class="eyebrow">PARTICIPANT · ${esc(id)}</p><h2>${esc(c.status)}</h2><p>${c.joined?'Enrolled in challenge':'Not enrolled'} · Partner signup: ${esc(c.signup?.status||'Not submitted')}</p><div class="admin-checklist">${steps.map(([name,n,target])=>`<div><div class="section-head"><span>${name}</span><strong>${n} / ${target} ${n>=target?'✓':''}</strong></div><progress max="${target}" value="${Math.min(n,target)}"></progress></div>`).join('')}</div><p>Recorded spins: ${p.spins}. A full spin day requires all 5 spins.</p><p>Requirements ${c.requirementsMet?'complete':'in progress'}. Qualification progress is separate from payment status. See TON withdrawals for approved, confirming and completed transfers.</p></article>${reportTable('Referred friends · latest returned 100',c.friends,[['displayName','Member'],['checkins','Check-in days / 3'],['spins','Spins / 10'],['partner','Partner signup'],['qualified','Qualified']])}`;
 $('#back-challenge').onclick=()=>challengePanel();$('#participant-history').onclick=()=>{openAdminSection('users');userDetail(id);};
 }catch(e){if(request!==challengeMemberRequest||section!=='challenge'||!panel.isConnected)return;panel.innerHTML=`<p role="alert">${esc(e.message)}</p><button id="back-challenge">← Participants</button>`;$('#back-challenge').onclick=()=>challengePanel();}
}

let reminderRequest=0;
async function remindersPanel(date=new Date().toISOString().slice(0,10),statusFilter='all',type='all',page=1){
 const panel=$('#panel'),request=++reminderRequest;panel.innerHTML='<p role="status">Loading reminder report…</p>';
 try{
 const r=await api('reminders?'+new URLSearchParams({date,status:statusFilter,type,page}));if(!panel.isConnected||section!=='reminders'||request!==reminderRequest)return;
 panel.innerHTML=`<article class="card"><h2>Daily reminders</h2><p>${esc(r.schedule)} · Progress series ends ${auditDate(r.progressEnds)}</p><p>Reports cover the retained 7-day delivery queue. Older records are unavailable. Sent means accepted by Telegram, not read. Users excluded before queueing are not counted as skipped.</p><form id="reminder-filters"><label>UTC date<input type="date" name="date" value="${esc(r.date)}" required></label><label>Status<select name="status">${['all','sent','pending','failed','skipped'].map(x=>`<option value="${x}" ${r.status===x?'selected':''}>${x}</option>`).join('')}</select></label><label>Reminder<select name="type">${['all','progress','checkin','challenge'].map(x=>`<option value="${x}" ${r.type===x?'selected':''}>${x}</option>`).join('')}</select></label><button type="submit">View report</button></form></article>${adminStats([['Queued',r.summary.total,'Selected UTC day · all types'],['Sent',r.summary.sent,'Accepted by Telegram'],['Pending',r.summary.pending,'Queued or retrying'],['Failed',r.summary.failed,'Retry limit reached'],['Skipped',r.summary.skipped,'Cancelled queue items']])}${reportTable('Daily delivery totals',r.daily,[['date','UTC date'],['total','Queued'],['sent','Sent'],['pending','Pending'],['failed','Failed'],['skipped','Skipped']])}<article class="card"><div class="section-head"><h2>Recipient deliveries</h2><span>${r.total} matching records</span></div>${r.entries.map(e=>`<details class="card"><summary>${esc(e.name)} · ${esc(e.type)} · ${esc(e.status)} · ${e.attempts} attempts</summary><p>Queued: ${auditDate(e.queuedAt)}${e.retryAt?' · Next attempt eligible: '+auditDate(e.retryAt):''}</p><p>${esc(e.note)}</p><p style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(e.message)}</p></details>`).join('')||'<p>No reminders recorded for these filters.</p>'}<div class="section-head"><button id="reminder-prev" ${r.page<=1?'disabled':''}>← Previous</button><span>Page ${r.page} / ${r.pages}</span><button id="reminder-next" ${r.page>=r.pages?'disabled':''}>Next →</button></div></article>`;
 $('#reminder-filters').onsubmit=e=>{e.preventDefault();const f=e.currentTarget;remindersPanel(f.elements.date.value,f.elements.status.value,f.elements.type.value);};
 $('#reminder-prev').onclick=()=>remindersPanel(r.date,r.status,r.type,r.page-1);$('#reminder-next').onclick=()=>remindersPanel(r.date,r.status,r.type,r.page+1);
 }catch(e){if(panel.isConnected&&section==='reminders'&&request===reminderRequest){panel.textContent=e.message;}}
}

async function socialTasksPanel(){
 const panel=$('#panel');panel.innerHTML='<p>Loading tasks…</p>';
 try{
 const {tasks,reviews=[]}=await api('social-tasks');if(!panel.isConnected||section!=='social-tasks')return;
 const form=t=>`<form class="card social-editor" data-social-id="${esc(t.id||'')}"><h2>${t.id?'Task #'+t.position:'New social task'}</h2><label>Title<input name="title" required maxlength="90" value="${esc(t.title||'')}"></label><label>Description<input name="description" required maxlength="300" value="${esc(t.description||'')}"></label><label>Task link<input name="url" type="url" required maxlength="2000" placeholder="https://" value="${esc(t.url||'')}"></label><div class="social-editor-fields"><label>Display order<input name="position" type="number" min="1" max="${tasks.length+(t.id?0:1)}" step="1" required value="${t.position||tasks.length+1}"></label><label>Icon<select name="icon">${['𝕏','↗','◎','◈'].map(x=>`<option${x===t.icon?' selected':''}>${x}</option>`).join('')}</select></label><label>tPRU reward<input name="reward" type="number" min="1" max="1000000" required value="${t.reward||500}"></label><label>Status<select name="active"><option value="true"${t.active!==0?' selected':''}>Active</option><option value="false"${t.active===0?' selected':''}>Paused</option></select></label></div><label>Verification<select name="inviteRequired">${t.inviteRequired?'':'<option value="false">Participant confirmation</option>'}<option value="true"${t.inviteRequired?' selected':''}>Invite code + admin approval</option></select></label><div class="social-card-preview"></div><button type="submit">${t.id?'Save changes':'Create task'}</button></form>`;
 panel.innerHTML='<p>Set Display order: 1 appears first, 2 second, and so on. Moving a task shifts the others automatically. Paused tasks keep their position but are hidden from users. Edit links or publish new cards to the Mini App. Existing claims stay recorded. Select invite code review for signups that need admin approval. Once enabled, verification stays required for this task.</p><div class="social-editors">'+[{},...tasks].map(form).join('')+'</div>';
  const queue=document.createElement('section');
 queue.className='card invite-queue';
 queue.innerHTML=`<h2>Invite codes · ${reviews.length} under review</h2>
  <p>Check each signup and invite code before approving. The user can claim once after approval.</p>
  ${reviews.map((r,i)=>`<article class="proof-row"><div><strong>${esc(tasks.find(t=>t.id===r.task_id)?.title||r.task_id)}</strong>
    <p>@${esc(r.username)} · ${esc(r.public_id)} · ${new Date(r.submitted_at).toUTCString()}</p>
    <code>${esc(r.code)}</code></div><div><button data-proof="${i}" value="approved">Approve</button>
    <button data-proof="${i}" value="rejected">Reject</button></div></article>`).join('')||'<p>No pending codes.</p>'}`;
 panel.prepend(queue);
 for(const button of queue.querySelectorAll('[data-proof]'))button.onclick=()=>{
  const r=reviews[button.dataset.proof];
  if(!confirm(button.textContent+' the invite code for @'+r.username+'?'))return;
  action(button,async()=>{
   await api('social-review',{id:r.id,status:button.value});
   button.closest('article').remove();
   const count=queue.querySelectorAll('article').length;
   queue.querySelector('h2').textContent='Invite codes · '+count+' under review';
  });
 };

 panel.querySelectorAll('form').forEach(f=>{
 const preview=()=>{const d=formData(f);f.querySelector('.social-card-preview').innerHTML=`<span>${esc(d.icon)}</span><div><strong>${esc(d.title||'Task title')}</strong><small>${esc(d.description||'Task description')}</small></div><b>+${esc(d.reward)}<small>tPRU</small></b>`;};f.oninput=preview;preview();
 f.onsubmit=e=>{e.preventDefault();action(e.submitter,async()=>{const d=formData(f),existing=tasks.find(t=>t.id===f.dataset.socialId);await api('social-tasks',{...d,inviteRequired:d.inviteRequired==='true',...(existing?{id:existing.id,revision:existing.revision}:{}),position:Number(d.position),reward:Number(d.reward),active:d.active==='true'});await socialTasksPanel();status('Saved. Mini App cards refresh automatically within 30 seconds.');});};
 });
 }catch(error){if(panel.isConnected)panel.textContent=error.message;}
}

let treasurySdk;
async function connectTreasury(network='testnet'){
 if(!window.TON_CONNECT_UI)await new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='/vendor/tonconnect-ui.min.js';s.onload=resolve;s.onerror=()=>reject(Error('Wallet SDK could not load.'));document.head.append(s);});
 if(!treasurySdk){treasurySdk=new window.TON_CONNECT_UI.TonConnectUI({manifestUrl:location.origin+'/tonconnect-manifest.json',analytics:{mode:'off'}});treasurySdk.setConnectionNetwork(network==='mainnet'?'-239':'-3');treasurySdk.onStatusChange(()=>{if(section==='ton-withdrawals')tonWithdrawalsPanel();});await treasurySdk.connectionRestored;}
 if(!treasurySdk.connected)await treasurySdk.openModal();
}
async function tonWithdrawalsPanel(){
 const panel=$('#panel');panel.innerHTML='<p>Loading TON withdrawals…</p>';
 try{const d=await api('ton-withdrawals');if(section!=='ton-withdrawals')return;
 panel.innerHTML=`<article class="card"><h2>TON withdrawals · ${esc(d.network)}</h2><p>Approve, sign from the treasury wallet, then verify delivery. ${d.network==='mainnet'?'REAL TON — mainnet payment.':'Test TON only.'}</p><p style="overflow-wrap:anywhere">Treasury: ${esc(d.treasury||'Not configured')}</p><button id="connect-treasury">${treasurySdk?.connected?'Disconnect admin wallet':'1. Connect admin wallet'}</button><p>${treasurySdk?.connected?'Wallet connected. Approve the request below, then confirm the transfer in your wallet.':'Connect the treasury wallet first. Connecting alone does not approve or send a payment.'}</p><p>Approved requests are locked against repeat approval. If a wallet request is cancelled or interrupted, reconcile it before sending anything again.</p></article>${d.rows.map(r=>`<article class="card"><span class="pill">${esc(r.note?.startsWith('Transfer received')?'Needs review · storage fees':r.status==='paid'?'Completed':r.status==='approved'?'Approved · payment unconfirmed':r.status)}</span><h3>${esc(r.name)} · ${Number(r.amount)/1e9} ${d.network==='mainnet'?'TON':'test TON'}</h3><p style="overflow-wrap:anywhere">${esc(r.address)}</p><small>${esc(r.id)}</small>${r.note?`<p role="status">${esc(r.note)}</p>`:''}${r.status==='pending'?`<button data-ton-approve="${esc(r.id)}">2. Approve & sign payment</button><form data-ton-reject="${esc(r.id)}"><label>Rejection reason<input name="note" required minlength="5" maxlength="500"></label><button>Reject request</button></form>`:r.status==='approved'?`<button data-ton-check="${esc(r.id)}">Check payment</button>${d.network==='mainnet'&&r.valid_until?`<p>Signing expires at ${new Date(r.valid_until*1000).toLocaleString()}. If interrupted, refresh one minute after expiry.</p>${Date.now()>=(Number(r.valid_until)+60)*1000?`<button data-ton-restore="${esc(r.id)}">Verify & reopen unpaid request</button>`:''}`:''}`:r.tx_hash?`<a target="_blank" rel="noopener noreferrer" href="https://${d.network==='testnet'?'testnet.':''}tonviewer.com/transaction/${esc(r.tx_hash)}">Confirmed transaction</a>`:`<p>${esc(r.note)}</p>`}</article>`).join('')||'<p>No withdrawal requests.</p>'}`;
 $('#connect-treasury').onclick=()=>action($('#connect-treasury'),async()=>{if(treasurySdk?.connected){await treasurySdk.disconnect();await tonWithdrawalsPanel();return;}await connectTreasury(d.network);});
 panel.querySelectorAll('[data-ton-approve]').forEach(b=>b.onclick=()=>action(b,async()=>{
 if(!d.treasury)throw Error('Configure a treasury first.');
 await connectTreasury(d.network);
 if(!treasurySdk.connected){status('Finish connecting your admin wallet, then click Approve & sign payment.');return;}
 if(treasurySdk.account.chain!==(d.network==='mainnet'?'-239':'-3')||treasurySdk.account.address!==d.treasury)throw Error('Select the configured treasury wallet on the selected TON network.');
 if(!confirm('Approve this '+d.network+' withdrawal and sign the transfer in your treasury wallet?'))return;
 const result=await api('ton-withdrawal-review',{id:b.dataset.tonApprove,decision:'approve'});
 try{await treasurySdk.sendTransaction(result.transaction);}catch{
  throw Error('Wallet signing was interrupted. Check payment first. If unpaid, refresh one minute after expiry and select Verify & reopen unpaid request.');
 }finally{await tonWithdrawalsPanel();}
 status('Wallet request submitted. Use Check payment to verify delivery.');
 }));
 panel.querySelectorAll('[data-ton-check]').forEach(b=>b.onclick=()=>action(b,async()=>{await api('ton-withdrawal-confirm',{id:b.dataset.tonCheck});await tonWithdrawalsPanel();}));
 panel.querySelectorAll('[data-ton-restore]').forEach(b=>b.onclick=()=>action(b,async()=>{await api('ton-withdrawal-review',{id:b.dataset.tonRestore,decision:'restore'});await tonWithdrawalsPanel();}));
 panel.querySelectorAll('[data-ton-reject]').forEach(f=>f.onsubmit=ev=>{ev.preventDefault();action(f.querySelector('button'),async()=>{await api('ton-withdrawal-review',{id:f.dataset.tonReject,decision:'reject',note:f.elements.note.value});await tonWithdrawalsPanel();});});
 }catch(err){panel.textContent=err.message;}
}
