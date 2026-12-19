import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {defaultPolicy} from '../src/reward-policy.js';
import {quests} from '../src/content.js';
test('admin portal presents task publishing and saves numeric earning settings',async t=>{
 const html=await readFile(new URL('../public/portal.html',import.meta.url),'utf8');
 const code=await readFile(new URL('../public/portal.js',import.meta.url),'utf8');
 const dom=new JSDOM(html,{url:'https://pruvo.example/admin',runScripts:'outside-only'});t.after(()=>dom.window.close());
 const calls=[];
 const dashboard={role:'admin',campaigns:[],brands:[],offers:[],redemptions:[],audit:[],rewardPolicy:{revision:0,...defaultPolicy()},builtinTasks:quests.map(({id,title})=>({id,title}))};
 dom.window.fetch=async(url,options)=>{calls.push({url,body:options.body&&JSON.parse(options.body)});if(url.includes('/analytics?')||url.endsWith('/operations'))return {ok:false,status:503,json:async()=>({error:'Temporarily unavailable'})};return {ok:true,json:async()=>url.endsWith('/dashboard')?dashboard:{ok:true}};};
 dom.window.eval(code);
 const flush=()=>new Promise(resolve=>setTimeout(resolve,0));await flush();
 const doc=dom.window.document;
 assert.equal(doc.documentElement.dataset.portal,'admin');
 assert.ok(doc.querySelector('.admin-sidebar'));
 assert.match(doc.querySelector('#panel').textContent,/unavailable/);
 doc.querySelector('[data-section=campaigns]').click();
 assert.ok(doc.querySelector('#campaign-form'));
 assert.match(doc.querySelector('#campaign-form button').textContent,/Publish task/);
 doc.querySelector('[data-section="reward-settings"]').click();
 const f=doc.querySelector('#earning-settings');f.elements.daily.value='250';
 f.dispatchEvent(new dom.window.SubmitEvent('submit',{bubbles:true,cancelable:true,submitter:f.querySelector('button')}));await flush();
 const call=calls.find(c=>c.url.endsWith('/reward-settings'));
 assert.equal(call.body.settings.daily,250);assert.equal(call.body.revision,0);
 assert.equal(call.body.settings.bonuses[0].points,200);
 assert.equal(doc.querySelector('#feedback').textContent,'Saved.');
});

test('broadcast preview renders text safely and submits a custom message once',async t=>{
 const html=await readFile(new URL('../public/portal.html',import.meta.url),'utf8');
 const code=await readFile(new URL('../public/portal.js',import.meta.url),'utf8');
 const dom=new JSDOM(html,{url:'https://pruvo.example/admin',runScripts:'outside-only'});t.after(()=>dom.window.close());
 const calls=[],report={enabled:true,eligible:2,unavailable:1,history:[]};
 dom.window.fetch=async(url,options)=>{calls.push({url,body:options.body&&JSON.parse(options.body)});if(url.includes('/analytics?')||url.endsWith('/operations'))return {ok:false,status:503,json:async()=>({error:'Temporarily unavailable'})};return {ok:true,json:async()=>url.endsWith('/dashboard')?{role:'admin',campaigns:[]}:report};};
 dom.window.eval(code);const flush=()=>new Promise(resolve=>setTimeout(resolve,0));await flush();
 const doc=dom.window.document;doc.querySelector('[data-section="broadcast"]').click();await flush();
 const f=doc.querySelector('#broadcast-form');f.elements.message.value='<img src=x onerror=alert(1)> Welcome!';f.elements.message.dispatchEvent(new dom.window.Event('input'));
 assert.equal(doc.querySelector('#broadcast-preview img'),null);assert.match(doc.querySelector('#broadcast-preview').textContent,/<img/);
 f.elements.confirmed.checked=true;f.dispatchEvent(new dom.window.SubmitEvent('submit',{bubbles:true,cancelable:true}));await flush();
 const sends=calls.filter(c=>c.url.endsWith('/broadcasts')&&c.body);assert.equal(sends.length,1);assert.equal(sends[0].body.message,'<img src=x onerror=alert(1)> Welcome!');assert.ok(sends[0].body.requestKey);
 assert.match(doc.querySelector('#feedback').textContent,/queued/);
});

test('photo picker previews, changes caption limit and submits the selected image',async t=>{
 const dom=new JSDOM(await readFile(new URL('../public/portal.html',import.meta.url),'utf8'),{url:'https://pruvo.example/admin',runScripts:'outside-only'});t.after(()=>dom.window.close());
 const calls=[],report={enabled:true,eligible:1,unavailable:0,history:[]},photo='data:image/png;base64,aGVsbG8=';
 dom.window.fetch=async(url,options)=>{calls.push({url,body:options.body&&JSON.parse(options.body)});if(url.includes('/analytics?')||url.endsWith('/operations'))return {ok:false,status:503,json:async()=>({error:'Temporarily unavailable'})};return {ok:true,json:async()=>url.endsWith('/dashboard')?{role:'admin',campaigns:[]}:report};};
 dom.window.FileReader=class{readAsDataURL(){this.result=photo;this.onload();}};
 dom.window.Image=class{naturalWidth=100;naturalHeight=100;set src(value){this.onload();}};
 dom.window.eval(await readFile(new URL('../public/portal.js',import.meta.url),'utf8'));const flush=()=>new Promise(r=>setTimeout(r,0));await flush();
 const doc=dom.window.document;doc.querySelector('[data-section="broadcast"]').click();await flush();
 const f=doc.querySelector('#broadcast-form');Object.defineProperty(f.elements.photo,'files',{value:[{type:'image/png',size:100,name:'announcement.png'}]});
 f.elements.photo.dispatchEvent(new dom.window.Event('change'));await flush();
 assert.equal(doc.querySelector('#broadcast-photo-preview').hidden,false);assert.equal(f.elements.message.maxLength,1024);assert.equal(f.elements.message.required,false);
 f.elements.message.value='Join the official channel';f.elements.message.dispatchEvent(new dom.window.Event('input'));f.elements.confirmed.checked=true;
 f.dispatchEvent(new dom.window.SubmitEvent('submit',{cancelable:true}));await flush();
 assert.equal(calls.find(c=>c.url.endsWith('/broadcasts')&&c.body).body.photo,photo);
 assert.equal(doc.querySelector('#broadcast-photo-preview').hidden,true);assert.equal(f.elements.message.maxLength,4000);
});

test('operations overview renders recorded counts and keeps delivery controls separate',async t=>{
 const dom=new JSDOM(await readFile(new URL('../public/portal.html',import.meta.url),'utf8'),{url:'https://pruvo.example/admin',runScripts:'outside-only'});t.after(()=>dom.window.close());
 const a={generatedAt:1,base:{total:12,referred:3},activity:{dau:4},timeline:[{day:'2026-12-01',active:4,joined:2}],rewards:[{type:'spin',points:1500,awards:2,users:1}],spins:{total:2,players:1,free:1,adSpins:1,fullDays:0},ads:{sessions:1,completed:1,used:1},referrals:{qualified:3,referrers:2,bonus:700},sponsors:[],notes:[]};
 const o={generatedAt:1,challenge:{joined:7,remaining:9993,pool:10000,partner:[{status:'pending',count:2}]},notifications:{enabled:11,optedOut:1,blocked:2},broadcasts:[{status:'failed',count:3}],outbox:[],errors:[],latest:[{id:'a',username:'<img src=x>',joined:1,onboarded:true},{id:'b',username:'user_0786a0d29ad9d507',fullName:'Priya Sharma',name:'Priya',joined:1,onboarded:true},{id:'c',username:'user_3b306b65224b9ad9',name:'Telegram member',joined:1}],notes:[],adsProvider:'Adsgram',spinRewards:[{points:250,chance:40},{points:5000,chance:2}]};
 dom.window.fetch=async url=>({ok:true,json:async()=>url.endsWith('/dashboard')?{role:'admin',campaigns:[]}:url.includes('/analytics?')?a:o});
 dom.window.eval(await readFile(new URL('../public/portal.js',import.meta.url),'utf8'));const flush=()=>new Promise(r=>setTimeout(r,0));await flush();const d=dom.window.document;
 assert.equal(d.querySelector('[data-section=overview]').getAttribute('aria-pressed'),'true');assert.match(d.querySelector('#panel').textContent,/7 participants/);assert.match(d.querySelector('#panel').textContent,/1,500/);assert.equal(d.querySelector('.admin-member-row img'),null);assert.match(d.querySelector('#panel').textContent,/Priya Sharma/);assert.match(d.querySelector('#panel').textContent,/Telegram member/);assert.doesNotMatch(d.querySelector('#panel').textContent,/user_[a-f0-9]{16}/);
 assert.equal(d.querySelector('[data-section=engagement]'),null);assert.equal(d.querySelector('[data-section=referrals]'),null);assert.ok(d.querySelector('[data-section=analytics]'));
 d.querySelector('[data-section=delivery]').click();await flush();assert.match(d.querySelector('#panel').textContent,/Separate from preference/);assert.ok(d.querySelector('#operations-export'));
});

test('Christmas section saves campaign dates, instructions and reward tables without changing the previous challenge',async t=>{
 const {Christmas}=await import('../src/christmas.js');
 const {Store}=await import('../src/store.js');
 const store=await Store.open(':memory:',()=>Date.UTC(2026,11,20));
 const campaign=new Christmas(store,{preview:true});
 await campaign.initialize();
 const {complete}=await import('./helpers.js');
 const {token}=await store.telegram({id:'92821',firstName:'Member',replayKey:'christmas-admin',startParam:''});
 const uid=await store.authenticate(token);
 await complete(store,uid);
 await campaign.run(uid,'join');
 const dom=new JSDOM(await readFile(new URL('../public/portal.html',import.meta.url),'utf8'),{url:'https://pruvo.example/admin',runScripts:'outside-only'});
 t.after(async()=>{dom.window.close();await store.close();});
 const doc=dom.window.document;
 const actor={role:'admin'};
 dom.window.fetch=async(url,options)=>({ok:url.endsWith('/dashboard')||url.endsWith('/christmas'),json:async()=>url.endsWith('/christmas')?campaign.admin(actor,options.body&&JSON.parse(options.body)):{role:'admin',campaigns:[]}});
 dom.window.eval(await readFile(new URL('../public/portal.js',import.meta.url),'utf8'));
 const flush=()=>new Promise(r=>setTimeout(r,20));
 await flush();
 doc.querySelector('[data-section="christmas"]').click();await flush();
 const f=doc.querySelector('#winter-settings');
 assert(f);assert.equal(f.elements.end.value,'2026-12-31');
 for(const key of ['start','end','days','spins','repeat','referrals','cycle0n','bonus0p','friend0n'])assert.equal(f.elements.namedItem(key).disabled,false);
 f.elements.start.value='2026-12-18';
 f.elements.end.value='2026-12-29';
 f.elements.spins.value='3';
 f.elements.cycle0n.value='0.025';
 f.elements.url.value='https://example.org/signup';
 f.elements.namedItem('title').value='Holiday Challenge';
 f.requestSubmit();await flush();
 const saved=await campaign.admin(actor);
 assert.equal(saved.settings.title,'Holiday Challenge');assert.equal(saved.url,'https://example.org/signup');
 assert.equal(saved.settings.end,Date.UTC(2026,11,30));assert.equal(saved.revision,1);
 assert.equal(saved.settings.start,Date.UTC(2026,11,18));
 assert.equal(saved.settings.spins,3);assert.equal(saved.settings.odds.cycle[0][0],0.025);
});

test('social task review shows code to admins and approves the matching submission',async t=>{
 const dom=new JSDOM(await readFile(new URL('../public/portal.html',import.meta.url),'utf8'),{url:'https://pruvo.example/admin',runScripts:'outside-only'});
 const w=dom.window;
 t.after(()=>w.close());w.confirm=()=>true;
 let decision;
 w.fetch=async(url,opts)=>{
  const responses={
   '/api/portal/dashboard':{role:'admin',campaigns:[]},
   '/api/portal/social-tasks':{tasks:[{id:'signup',active:1,title:'Signup',reward:2000,inviteRequired:true}],reviews:[{id:'record',task_id:'signup',submitted_at:1,username:'tester',code:'AB-123'}]},
   '/api/portal/social-review':{ok:true}
  };
  if(url.endsWith('/social-review'))decision=JSON.parse(opts.body);
  return {ok:!!responses[url],json:async()=>responses[url]||{}};
 };
 w.eval(await readFile(new URL('../public/portal.js',import.meta.url),'utf8'));
 const flush=()=>new Promise(r=>setTimeout(r,10));await flush();
 const find=selector=>w.document.querySelector(selector);
 find('[data-section="social-tasks"]').click();await flush();
 assert.equal(find('.proof-row code').textContent,'AB-123');
 assert.equal(find('[data-social-id="signup"] [name=inviteRequired]').value,'true');
 find('[data-proof][value=approved]').click();await flush();
 assert.deepEqual(decision,{id:'record',status:'approved'});
 assert.equal(find('.proof-row'),null);
});
