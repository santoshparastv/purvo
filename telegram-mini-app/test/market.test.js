import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {Store} from '../src/store.js';
import {Market} from '../src/market.js';
import {complete} from './helpers.js';
const adminKey='test-admin-key-not-production-1234567890';
async function fixture(t,postgres){
 let now=Date.parse('2026-11-18T12:00:00Z'),pool,engine;
 if(postgres){engine=new PGlite();let tail=Promise.resolve();const query=async(sql,values)=>{if(!values&&sql.includes('CREATE TABLE'))return engine.exec(sql);const result=await engine.query(sql,values);for(const field of result.fields||[])if([20,1700].includes(field.dataTypeID))for(const row of result.rows)if(row[field.name]!==null)row[field.name]=Number(row[field.name]);return {...result,rowCount:result.affectedRows};};const connect=async()=>{const previous=tail;let release;tail=new Promise(r=>release=r);await previous;return {query,release};};pool={connect,query:async(...args)=>{const c=await connect();try{return await c.query(...args);}finally{c.release();}},end:async()=>{}};}
 const s=await Store.open(postgres?'postgresql://fixture':':memory:',()=>now,pool?{pool}:{}),m=new Market(s,adminKey);t.after(async()=>{await s.close();await engine?.close();});
 const admin=await m.auth(await m.login(adminKey));
 const inv=await m.invite(admin,{name:'Learning Partner'}),brand=await m.auth(await m.login(inv.code));
 const user=async()=>{const a=await s.telegram({id:String(Math.floor(Math.random()*1e12)),firstName:'Learner',replayKey:randomUUID(),startParam:''});const uid=await s.authenticate(a.token);await complete(s,uid);return uid;};
 return {s,m,admin,brand,inv,user,advance:n=>now+=n};
}
const campaign=()=>({requestKey:randomUUID(),title:'Learn about our wallet',lesson:'Your recovery phrase controls your wallet. Keep it private and never share it with support.',url:'https://example.com',question:'Should you share your recovery phrase?',options:['Never','With everyone','Only in a group'],correct:0,reward:100,budget:100});
for(const pg of [false,true]){
 const name=pg?'PostgreSQL':'SQLite';
 test(name+': portal invitations, role boundaries, ownership and revocation',async t=>{
  const f=await fixture(t,pg),{m,admin,brand,inv}=f;
  await assert.rejects(()=>m.login(inv.code),{status:401});await assert.rejects(()=>m.invite(brand,{name:'Fake'}),{status:403});await assert.rejects(()=>m.createCampaign(admin,campaign()),{status:403});
  const a=await m.createCampaign(brand,campaign());const second=await m.invite(admin,{name:'Other Brand'});const other=await m.auth(await m.login(second.code));assert.equal((await m.dashboard(other)).campaigns.length,0);
  await assert.rejects(()=>m.reviewCampaign(brand,{id:a.id,status:'active',paidCents:100}),{status:403});assert.equal((await m.dashboard(brand)).campaigns[0].id,a.id);
  const token=await m.login((await m.invite(admin,{brandId:brand.brand_id})).code);await m.disableBrand(admin,{id:brand.brand_id});assert.equal(await m.auth(token),null);
  const adminToken=await m.login(adminKey);assert.equal(await new Market(f.s,'rotated-private-admin-key-1234567890').auth(adminToken),null);
  const exp=await m.invite(admin,{name:'Expiry'});f.advance(86400001);await assert.rejects(()=>m.login(exp.code),{status:401});
 });
 test(name+': reviewed learning campaign caps, answer privacy, replay and concurrent budget claims',async t=>{
  const {s,m,admin,brand,user}=await fixture(t,pg),u=await user(),v=await user(),d=campaign();
  const c=await m.createCampaign(brand,d);assert.equal((await m.createCampaign(brand,d)).id,c.id);assert.equal((await m.campaigns(u)).length,0);
  await m.reviewCampaign(admin,{id:c.id,status:'active',paidCents:20000,note:'Budget agreed'});
  const list=await m.campaigns(u);assert.equal('correct' in list[0],false);assert.equal('paid_cents' in list[0],false);
  const a=await m.start(u,{id:c.id}),b=await m.start(v,{id:c.id});assert.equal('correct' in a,false);assert.equal((await m.start(u,{id:c.id})).attemptId,a.attemptId);
  await assert.rejects(()=>m.answer(v,{attemptId:a.attemptId,answer:0}),{status:404});
  const results=await Promise.allSettled([m.answer(u,{attemptId:a.attemptId,answer:0}),m.answer(v,{attemptId:b.attemptId,answer:0})]);assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal((await m.answer(u,{attemptId:a.attemptId,answer:0})).awarded,false);assert.equal((await s.profile(u)).points,2600);
  const stats=(await m.dashboard(brand)).campaigns[0];assert.equal(stats.completed,1);assert.equal(stats.awarded,100);assert.equal(stats.costPerCompletion,200);assert.equal(stats.started,2);
 });
 test(name+': rewards reserve balance atomically, protect last stock and refund once',async t=>{
  const {s,m,admin,brand,user}=await fixture(t,pg),u=await user(),v=await user();
  await assert.rejects(()=>m.createOffer(brand,{}),{status:403});
  const o=await m.createOffer(admin,{title:'Partner benefit',description:'A real benefit fulfilled by the operator.',terms:'One per account. Delivery within two business days.',cost:2000,stock:1});
  const d={id:o.id,requestKey:randomUUID()};const r=await m.redeem(u,d);assert.equal((await m.redeem(u,d)).id,r.id);assert.equal((await s.profile(u)).points,500);await assert.rejects(()=>m.redeem(v,{id:o.id,requestKey:randomUUID()}),{status:409});
  assert.equal((await m.rewards(v)).redemptions.length,0);await assert.rejects(()=>m.fulfill(brand,{id:r.id,status:'fulfilled',delivery:'private'}),{status:403});
  await m.fulfill(admin,{id:r.id,status:'cancelled',delivery:'Partner could not deliver.'});await m.fulfill(admin,{id:r.id,status:'cancelled',delivery:'Again'});assert.equal((await s.profile(u)).points,2500);
  const next=await m.redeem(v,{id:o.id,requestKey:randomUUID()});await m.fulfill(admin,{id:next.id,status:'fulfilled',delivery:'YOUR-PRIVATE-CODE'});assert.equal((await m.rewards(v)).redemptions[0].delivery,'YOUR-PRIVATE-CODE');assert.equal((await m.rewards(u)).redemptions.some(x=>x.delivery==='YOUR-PRIVATE-CODE'),false);
  await assert.rejects(()=>m.fulfill(admin,{id:next.id,status:'cancelled',delivery:'Undo'}),{status:409});assert.equal((await s.profile(v)).points,500);
  const uh=await s.history(u),vh=await s.history(v);
  assert.equal(uh.filter(x=>x.type==='redemption').length,1);
  assert.equal(uh.filter(x=>x.type==='refund').length,1);
  assert.equal(uh.reduce((n,x)=>n+x.points,0),2500);
  assert.equal(vh.filter(x=>x.type==='refund').length,0);
  assert.equal(vh.reduce((n,x)=>n+x.points,0),500);
  const p=await s.profile(v);await s.updateSettings(v,{...p.settings,leaderboard:true,revision:p.settingsRevision});await s.daily(v);assert.equal((await s.leaderboard(v,'all','points')).you.points,2600);
  const expensive=await m.createOffer(admin,{title:'Too expensive',description:'An unavailable benefit for this balance.',terms:'One per user, with clear delivery.',cost:10000,stock:1});await assert.rejects(()=>m.redeem(v,{id:expensive.id,requestKey:randomUUID()}),{status:409});
 });
}

test('campaign retries, expiry, brand pause and mature return cohorts are explicit',async t=>{
 const f=await fixture(t,false),{m,admin,brand,user}=f,u=await user();const c=await m.createCampaign(brand,{...campaign(),budget:1000});await m.reviewCampaign(admin,{id:c.id,status:'active',paidCents:0});
 for(let i=0;i<3;i++){const a=await m.start(u,{id:c.id});assert.equal((await m.answer(u,{attemptId:a.attemptId,answer:1})).passed,false);}
 await assert.rejects(()=>m.start(u,{id:c.id}),{status:429});f.advance(86400000);
 const a=await m.start(u,{id:c.id});f.advance(600001);await assert.rejects(()=>m.answer(u,{attemptId:a.attemptId,answer:0}),{status:409});
 const next=await m.start(u,{id:c.id});await m.answer(u,{attemptId:next.attemptId,answer:0});
 f.advance(7*86400000);await m.visit(u);f.advance(86400000);const metrics=(await m.dashboard(brand)).campaigns[0];assert.equal(metrics.d7.eligible,1);assert.equal(metrics.d7.returned,1);assert.equal(metrics.d30.eligible,0);
 await m.pauseCampaign(brand,{id:c.id});assert.equal((await m.campaigns(await user())).length,0);
});
test('concurrent reward requests cannot overspend a balance across different offers',async t=>{
 const {s,m,admin,user}=await fixture(t,false),u=await user();const d={title:'A partner benefit',description:'Delivered manually by the partner.',terms:'One request per account, delivery in two days.',cost:2000,stock:2};const a=await m.createOffer(admin,d),b=await m.createOffer(admin,d);
 const results=await Promise.allSettled([m.redeem(u,{id:a.id,requestKey:randomUUID()}),m.redeem(u,{id:b.id,requestKey:randomUUID()})]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal((await s.profile(u)).points,500);
});

for(const pg of [false,true]){
 test(`${pg?'PostgreSQL':'SQLite'}: admin reward settings are versioned, persistent and preserve prior credits`,async t=>{
  const {s,m,admin,brand,user,advance}=await fixture(t,pg),uid=await user();
  const before=await s.daily(uid);assert.equal(before.dailyReward,100);
  const policy=(await m.dashboard(admin)).rewardPolicy;
  const settings={...policy,daily:250,streak7:1200,streak30:6000,bonuses:policy.bonuses.map((b,i)=>({...b,points:b.points+(i===0?50:0)})),tiers:policy.tiers.map((r,i)=>({...r,percent:i===0?2:r.percent}))};
  await assert.rejects(()=>m.updateRewards(brand,{revision:0,settings}),{status:403});
  await assert.rejects(()=>m.updateRewards(admin,{revision:0,settings:{...settings,daily:-1}}),{status:400});
  await m.updateRewards(admin,{revision:0,settings});
  await assert.rejects(()=>m.updateRewards(admin,{revision:0,settings}),{status:409});
  assert.equal((await s.profile(uid)).points,before.profile.points);
  assert.equal((await s.daily(uid)).awarded,false);
  assert.equal((await s.profile(uid)).referralRewards.nextBonus,250);
  assert.equal((await s.profile(uid)).referralRewards.ratePercent,2);
  advance(86400000);const next=await s.daily(uid);assert.equal(next.profile.points,before.profile.points+250);
  assert.equal((await new Market(s,adminKey).dashboard(admin)).rewardPolicy.daily,250);
  assert.ok((await m.dashboard(admin)).audit.some(a=>a.action==='reward_settings_updated'));
  const friend=await user();
  await s.db.prepare('UPDATE users SET referrer_id=? WHERE id=?').run(uid,friend);
  const balance=(await s.profile(uid)).points;
  await s.tx(()=>s.grant(friend,`quest:${friend}:ton-basics-v1`,'quest',500));
  assert.equal((await s.profile(uid)).points,balance+250+10);
  assert.equal((await s.db.prepare('SELECT bonus_points FROM referral_qualifications WHERE friend_id=?').get(friend)).bonus_points,250);
  assert.equal(await s.tx(()=>s.grant(friend,`quest:${friend}:ton-basics-v1`,'quest',500)),false);
  assert.equal((await s.profile(uid)).points,balance+260);

 });
 test(`${pg?'PostgreSQL':'SQLite'}: admins publish tasks, edit future rewards and reject unauthorized edits`,async t=>{
  const {s,m,admin,brand,user}=await fixture(t,pg),uid=await user(),d=campaign();d.budget=10000;
  await assert.rejects(()=>m.createTask(brand,d),{status:403});
  const task=await m.createTask(admin,d);assert.equal((await m.createTask(admin,d)).id,task.id);
  assert.equal((await m.campaigns(uid))[0].id,task.id);
  const change={id:task.id,expectedReward:100,expectedBudget:10000,reward:300,budget:10000};
  await assert.rejects(()=>m.updateTaskReward(brand,change),{status:403});
  await m.updateTaskReward(admin,change);
  await assert.rejects(()=>m.updateTaskReward(admin,change),{status:409});
  const attempt=await m.start(uid,{id:task.id});assert.equal(attempt.reward,300);
  const done=await m.answer(uid,{attemptId:attempt.attemptId,answer:0});assert.equal(done.reward,300);
  await m.updateTaskReward(admin,{...change,expectedReward:300,reward:200});
  assert.equal((await m.answer(uid,{attemptId:attempt.attemptId,answer:0})).reward,300);
  assert.equal((await s.profile(uid)).points,2800);
  await assert.rejects(()=>m.updateTaskReward(admin,{...change,expectedReward:200,reward:100,budget:200}),{status:400});
 });
}

for(const pg of [false,true])test((pg?'PostgreSQL':'SQLite')+': self-service partner accounts, onboarding and recovery',async t=>{
 const {m,s,admin}=await fixture(t,pg),d={name:'Partner Owner',email:'OWNER@example.com',password:'a sufficiently long password'};
 await assert.rejects(()=>m.signup({...d,password:'short'}),{status:400});
 const signed=await m.signup(d),actor=await m.auth(signed.token);
 assert.equal(actor.role,'brand');assert.equal((await m.dashboard(actor)).project,null);
 await assert.rejects(()=>m.signup({...d,email:'owner@example.com'}),{status:409});
 assert.equal((await s.db.prepare('SELECT COUNT(*) AS n FROM partner_accounts').get()).n,1);
 assert.notEqual((await s.db.prepare('SELECT password_hash FROM partner_accounts').get()).password_hash,d.password);
 await assert.rejects(()=>m.signin({...d,password:'wrong password'}),{status:401});
 await assert.rejects(()=>m.createCampaign(actor,campaign()),{status:409});
 await assert.rejects(()=>m.project(actor,{name:'Example',website:'javascript:alert(1)',category:'AI',description:'A project description that is sufficiently long for testing.',goal:'Reach participants'}),{status:400});
 await m.project(actor,{name:'Example',website:'https://example.com',category:'AI',description:'A project description that is sufficiently long for testing.',goal:'Reach participants'});
 const created=await m.createCampaign(actor,campaign());assert.equal((await m.dashboard(actor)).campaigns[0].status,'review');
 const other=await m.auth((await m.signup({...d,email:'other@example.com'})).token);assert.equal((await m.dashboard(other)).campaigns.length,0);
 await assert.rejects(()=>m.pauseCampaign(other,{id:created.id}),{status:404});
 const second=await m.signin(d);
 await assert.rejects(()=>m.recover({...d,recovery:'invalid'}),{status:401});
 const recovered=await m.recover({...d,password:'a different strong password',recovery:signed.recovery});
 assert.equal(await m.auth(signed.token),null);assert.equal(await m.auth(second),null);
 await assert.rejects(()=>m.recover({...d,recovery:signed.recovery}),{status:401});
 await assert.rejects(()=>m.signin(d),{status:401});
 assert(await m.signin({...d,password:'a different strong password'}));
 assert.equal('password_hash' in (await m.dashboard(await m.auth(recovered.token))).account,false);
 await m.disableBrand(admin,{id:actor.brand_id});assert.equal(await m.auth(recovered.token),null);
 await assert.rejects(()=>m.signin({...d,password:'a different strong password'}),{status:401});
});

for(const pg of [false,true])test((pg?'PostgreSQL':'SQLite')+': Google authorization binds browser, consumes state and isolates account linking',async t=>{
 const {PartnerGoogle}=await import('../src/partner-google.js');
 const {m,s,admin,advance}=await fixture(t,pg);let profile={sub:'google-subject',email:'google@example.com',email_verified:true,name:'Google Owner'},tokenFailure=false;const calls=[];
 const g=new PartnerGoogle(m,{clientId:'client-id',clientSecret:'secret',fetcher:async(url,o)=>{calls.push({url,o});return {ok:!tokenFailure,json:async()=>url.endsWith('/token')?{access_token:'test-access'}:profile};}});
 const origin='https://pruvo.example';
 const begin=()=>g.begin(origin);const params=b=>new URLSearchParams({state:new URL(b.url).searchParams.get('state'),code:'authorization-code'});
 const b=await begin();assert(new URL(b.url).searchParams.get('code_challenge'));assert.equal(new URL(b.url).searchParams.get('redirect_uri'),origin+'/api/portal/google/callback');
 await assert.rejects(()=>g.finish(origin,params(b),'wrong-browser'),{status:400});assert.equal(calls.length,0);
 const signed=await g.finish(origin,params(b),b.browser),a=await m.auth(signed);assert.equal(a.role,'brand');assert.equal((await m.dashboard(a)).project,null);
 assert.equal(new URLSearchParams(calls[0].o.body).get('client_secret'),'secret');assert(new URLSearchParams(calls[0].o.body).get('code_verifier'));
 await assert.rejects(()=>g.finish(origin,params(b),b.browser),{status:400});
 await assert.rejects(()=>m.signin({email:profile.email,password:'anything-at-all'}),{status:401});
 const b2=await begin();assert.equal((await m.auth(await g.finish(origin,params(b2),b2.browser))).brand_id,a.brand_id);
 profile={...profile,sub:'other-google-subject',email:'password@example.com'};
 const original=await m.signup({name:'Password Owner',email:profile.email,password:'long strong password'});
 const collision=await begin();await assert.rejects(()=>g.finish(origin,params(collision),collision.browser),{status:409});
 const link=await g.begin(origin,original.token);assert.equal((await m.auth(await g.finish(origin,params(link),link.browser))).brand_id,(await m.auth(original.token)).brand_id);
 assert.equal((await m.dashboard(await m.auth(original.token))).googleLinked,true);
 const expired=await begin();advance(600001);await assert.rejects(()=>g.finish(origin,params(expired),expired.browser),{status:400});
 profile={...profile,sub:'unverified-subject',email:'unverified@example.com',email_verified:false};const unverified=await begin();await assert.rejects(()=>g.finish(origin,params(unverified),unverified.browser),{status:401});
 const cancelled=await begin();const cancelledParams=params(cancelled);cancelledParams.set('error','access_denied');await assert.rejects(()=>g.finish(origin,cancelledParams,cancelled.browser),{status:400});
 tokenFailure=true;const failed=await begin();await assert.rejects(()=>g.finish(origin,params(failed),failed.browser),{status:502});tokenFailure=false;
 profile={sub:'google-subject',email:'google@example.com',email_verified:true,name:'Google Owner'};await m.disableBrand(admin,{id:a.brand_id});const disabled=await begin();await assert.rejects(()=>g.finish(origin,params(disabled),disabled.browser),{status:403});
 assert.equal((await s.db.prepare('SELECT COUNT(*) AS n FROM partner_google').get()).n,2);
});

test('PostgreSQL social catalog saves and exposes admin cards',async t=>{
 const {listSocialTasks,saveSocialTask}=await import('../src/social-tasks.js');
 const {s,m,admin,brand}=await fixture(t,true);
 const d={title:'Community task',description:'Visit the community',url:'https://example.com/',icon:'↗',reward:500,active:true};
 await assert.rejects(()=>saveSocialTask(s,m,brand,d),{status:403});
 const created=await saveSocialTask(s,m,admin,d);
 assert.equal((await listSocialTasks(s)).find(x=>x.id===created.id).url,d.url);
 assert.equal((await listSocialTasks(s)).find(x=>x.id===created.id).reward,500);
});
