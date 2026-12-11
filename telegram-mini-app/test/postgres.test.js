import {UserAudit} from '../src/user-audit.js';
import {AdminAuth} from '../src/admin-auth.js';
import {Market as AdminMarket} from '../src/market.js';
import {Analytics} from '../src/analytics.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {Store} from '../src/store.js';
import {WalletService} from '../src/wallet.js';
import {complete,pass} from './helpers.js';
import {randomUUID} from 'node:crypto';
import {handleTelegramUpdate} from '../src/telegram.js';
import {setSubscription,flushNotifications} from '../src/notifications.js';
import {rememberReferral} from '../src/referrals.js';

test('PostgreSQL 11 to 12 migration reserves existing usernames and preserves claims and balances',async t=>{
 const pool=await embeddedPool();t.after(()=>pool.destroy());
 const a=await Store.open('postgresql://fixture',Date.now,{pool});const auth=await a.telegram({id:'44412',firstName:'Learner',replayKey:'growth-migration',startParam:''});const uid=await a.authenticate(auth.token);await complete(a,uid);await a.daily(uid);const original=await a.profile(uid);
 await a.db.exec('DROP TABLE referral_aliases,user_activity,referral_pings');await a.db.exec('UPDATE schema_version SET version=11 WHERE version=20');
 const b=await Store.open('postgresql://fixture',Date.now,{pool});assert.equal((await b.profile(uid)).points,2600);assert.equal((await b.profile(uid)).streak.days,1);
 assert.equal((await b.db.prepare('SELECT alias FROM referral_aliases WHERE user_id=?').get(uid)).alias,original.username);assert.equal((await b.db.prepare('SELECT MAX(version) AS version FROM schema_version').get()).version,20);
});

async function embeddedPool(){
  const engine=new PGlite();let tail=Promise.resolve();
  const query=async(sql,values)=>{
    if(!values&&sql.includes('CREATE TABLE'))return engine.exec(sql);
    const result=await engine.query(sql,values);
    for(const field of result.fields||[])if([20,1700].includes(field.dataTypeID))for(const row of result.rows)if(row[field.name]!==null)row[field.name]=Number(row[field.name]);
    return {...result,rowCount:result.affectedRows};
  };
  const connect=async()=>{const prior=tail;let release;tail=new Promise(r=>release=r);await prior;return {query,release};};
  return {connect,query:async(...args)=>{const c=await connect();try{return await c.query(...args);}finally{c.release();}},end:async()=>{},destroy:()=>engine.close()};
}
test('PostgreSQL schema preserves account rules, rewards, immutable ledger, rankings and report privacy',async t=>{
  const pool=await embeddedPool();t.after(()=>pool.destroy());
  const a=await Store.open('postgresql://fixture',Date.now,{pool}),b=await Store.open('postgresql://fixture',Date.now,{pool});
  const auth=await a.telegram({id:'99001',firstName:'Learner',replayKey:'first',startParam:''}),uid=await a.authenticate(auth.token);
  await assert.rejects(()=>a.spin(uid),{status:403});await complete(a,uid);
  assert.equal((await a.profile(uid)).memberNumber,1);assert.equal((await a.profile(uid)).badges.every(x=>x.earned),true);
  const claims=await Promise.all(Array.from({length:8},(_,i)=>(i%2?a:b).daily(uid)));
  assert.equal(claims.filter(x=>x.awarded).length,1);assert.equal((await b.profile(uid)).points,2600);
  await pass(a,uid);assert.equal((await b.profile(uid)).knowledge,0);
  await assert.rejects(()=>a.db.exec('UPDATE ledger SET points=999999'),/immutable/);
  await assert.rejects(()=>a.db.exec('DELETE FROM ledger'),/immutable/);
  const p=await a.profile(uid);await a.updateSettings(uid,{...p.settings,leaderboard:true,revision:p.settingsRevision});
  const rank=await b.leaderboard(uid);assert.equal(rank.you.rank,1);assert.equal(rank.you.points,3100);assert.equal(typeof rank.you.points,'number');
  const other=await b.telegram({id:'99002',firstName:'Other',replayKey:'second',startParam:''}),otherId=await a.authenticate(other.token);
  await complete(b,otherId);assert.equal((await b.profile(otherId)).memberNumber,2);
  await assert.rejects(()=>b.saveIdentity(otherId,{fullName:'Another Learner',username:p.username.toUpperCase(),email:'another@example.com',twitter:'learner',discord:'another.learner',privacyAcknowledged:true,revision:1}),{status:409});
  const report={requestKey:randomUUID(),title:'Profile display issue',area:'account',severity:'low',steps:'Open the profile and compare the saved display setting after refreshing.',impact:'The displayed setting could be confusing.',acknowledged:true};
  const reports=await Promise.all([a.submitReport(uid,report),b.submitReport(uid,report)]);assert.equal(reports.filter(x=>x.created).length,1);assert.deepEqual(await b.reports(otherId),[]);
  assert.equal(typeof (await a.exportAccount(uid)).rewards[0].createdAt,'number');
  const wallet=await WalletService.open(a);assert.equal((await wallet.challenge(uid,auth.token)).payload.length,43);assert.equal((await wallet.status(uid)).connected,false);
  await assert.rejects(()=>b.telegram({id:'99003',firstName:'Replay',replayKey:'first',startParam:''}),{status:409});
});
test('PostgreSQL enforces all five spin slots across store instances, ad sessions and UTC reset',async t=>{
  const pool=await embeddedPool();t.after(()=>pool.destroy());let now=Date.parse('2026-11-17T12:00:00Z');
  const a=await Store.open('postgresql://fixture',()=>now,{pool}),b=await Store.open('postgresql://fixture',()=>now,{pool});
  const auth=await a.sandbox(),uid=await a.authenticate(auth.token);await complete(a,uid);
  assert.equal((await a.spin(uid)).awarded,true);
  for(let slot=2;slot<=5;slot++){
    await assert.rejects(()=>a.spin(uid,{slot},auth.token),{status:403});
    const ad=await a.startSpinAd(uid,auth.token);
    for(let i=0;i<=30;i++){if(i)now+=1000;await b.spinAdProgress(uid,auth.token,{id:ad.id,sequence:i,position:i,playing:true});}
    const claims=await Promise.all([a.spin(uid,{slot,adId:ad.id},auth.token),b.spin(uid,{slot,adId:ad.id},auth.token)]);
    assert.equal(claims.filter(x=>x.awarded).length,1);
  }
  assert.equal((await b.profile(uid)).spinsToday,5);await assert.rejects(()=>b.startSpinAd(uid,auth.token),{status:409});
  now+=86400000;assert.equal((await a.profile(uid)).spinsToday,0);assert.equal((await b.spin(uid)).awarded,true);
});

test('PostgreSQL rate limits are shared between instances and reset atomically',async t=>{
  const pool=await embeddedPool();t.after(()=>pool.destroy());let now=100000;
  const a=await Store.open('postgresql://fixture',()=>now,{pool}),b=await Store.open('postgresql://fixture',()=>now,{pool});
  const results=await Promise.all(Array.from({length:20},(_,i)=>(i%2?a:b).consumeRateLimit('shared',15)));
  assert.equal(results.filter(x=>x.allowed).length,15);
  assert.equal((await b.consumeRateLimit('other',15)).allowed,true);
  now+=60000;assert.equal((await a.consumeRateLimit('shared',15)).allowed,true);
});

test('PostgreSQL v6 upgrades without losing users and deduplicates Telegram replies across instances',async t=>{
  const pool=await embeddedPool();t.after(()=>pool.destroy());
  const a=await Store.open('postgresql://fixture',Date.now,{pool});
  const auth=await a.sandbox(),uid=await a.authenticate(auth.token);
  await a.db.exec('DROP TABLE telegram_updates');
  await a.db.exec('UPDATE schema_version SET version=6');
  const b=await Store.open('postgresql://fixture',Date.now,{pool});
  assert.equal((await b.db.prepare('SELECT MAX(version) AS version FROM schema_version').get()).version,20);
  assert.equal((await b.profile(uid)).points,2500);
  let calls=0;const options={botToken:'fixture',botUsername:'pruvo_app_bot',origin:'https://pruvo.example',fetcher:async()=>{calls++;return {json:async()=>({ok:true})};}};
  const update={update_id:123,message:{text:'/start',chat:{type:'private',id:111},from:{id:111,is_bot:false}}};
  await handleTelegramUpdate(update,{...options,store:a});await handleTelegramUpdate(update,{...options,store:b});
  assert.equal(calls,1);
});

test('PostgreSQL v7 upgrade preserves accounts and processes referral notifications across instances',async t=>{
  const pool=await embeddedPool();t.after(()=>pool.destroy());
  const a=await Store.open('postgresql://fixture',Date.now,{pool});
  const auth=await a.telegram({id:'77701',firstName:'Private',replayKey:'owner',startParam:''}),uid=await a.authenticate(auth.token);
  for(const table of ['telegram_referral_intents','telegram_outbox','telegram_subscribers'])await a.db.exec('DROP TABLE '+table);
  await a.db.exec('UPDATE schema_version SET version=7');
  const b=await Store.open('postgresql://fixture',Date.now,{pool});
  assert.equal((await b.profile(uid)).points,2500);
  await setSubscription(b,'77701',true);await rememberReferral(b,77702,'ref_'+auth.profile.referralCode);
  await a.telegram({id:'77702',firstName:'Private Friend',replayKey:'friend',startParam:''});
  let sent=0;const options={botToken:'fixture',origin:'https://pruvo.example',fetcher:async()=>{sent++;return {json:async()=>({ok:true})};}};
  await Promise.all([flushNotifications({...options,store:a}),flushNotifications({...options,store:b})]);
  assert.equal(sent,1);assert.equal((await a.db.prepare("SELECT COUNT(*) AS n FROM telegram_outbox WHERE status='sent'").get()).n,1);
});

test('PostgreSQL v8 migration preserves legacy bonuses and new referrals stay atomic across instances',async t=>{
  const pool=await embeddedPool();t.after(()=>pool.destroy());
  const a=await Store.open('postgresql://fixture',Date.now,{pool});
  const owner=await a.telegram({id:'81001',firstName:'Owner',replayKey:'81001',startParam:''}),oid=await a.authenticate(owner.token);
  const old=await a.telegram({id:'81002',firstName:'Old',replayKey:'81002',startParam:'ref_'+owner.profile.referralCode}),oldid=await a.authenticate(old.token);
  await a.db.prepare("INSERT INTO ledger(user_id,event_key,type,points,knowledge,created_at) VALUES(?,?,'referral',250,0,?)").run(oid,'referral:'+oldid,Date.now());
  for(const name of ['referral_commissions','referral_fractional','referral_qualifications'])await a.db.exec('DROP TABLE '+name);
  await a.db.exec('UPDATE schema_version SET version=8');
  const b=await Store.open('postgresql://fixture',Date.now,{pool});
  await complete(b,oldid);
  assert.equal((await b.profile(oid)).referralRewards.bonusPoints,250);assert.equal((await b.profile(oid)).referrals,1);
  const friends=[];
  for(let i=0;i<2;i++){const auth=await b.telegram({id:String(81003+i),firstName:'Friend',replayKey:'new'+i,startParam:'ref_'+owner.profile.referralCode});const uid=await b.authenticate(auth.token);await complete(b,uid);friends.push(uid);}
  await Promise.all([pass(a,friends[0]),pass(b,friends[1])]);
  const p=await a.profile(oid);assert.equal(p.referrals,3);assert.equal(p.referralRewards.bonusPoints,1050);assert.equal(p.referralRewards.sharePoints,50);
  const q=await b.db.prepare('SELECT ordinal,bonus_points FROM referral_qualifications WHERE referrer_id=? ORDER BY ordinal').all(oid);
  assert.deepEqual(q.map(x=>[x.ordinal,x.bonus_points]),[[1,250],[2,300],[3,500]]);
  await Promise.all([a.daily(friends[0]),b.daily(friends[0])]);assert.equal((await b.profile(oid)).referralRewards.sharePoints,55);
  const c=await Store.open('postgresql://fixture',Date.now,{pool});assert.equal((await c.profile(oid)).referralRewards.bonusPoints,1050);
});

test('two PostgreSQL instances cannot claim the same available username',async t=>{
  const pool=await embeddedPool();t.after(()=>pool.destroy());
  const a=await Store.open('postgresql://fixture',Date.now,{pool}),b=await Store.open('postgresql://fixture',Date.now,{pool});
  const first=await a.sandbox(),second=await b.sandbox(),uidA=await a.authenticate(first.token),uidB=await b.authenticate(second.token);
  assert.equal((await a.usernameAvailability(uidA,'Shared_Name')).available,true);
  assert.equal((await b.usernameAvailability(uidB,'shared_name')).available,true);
  const outcomes=await Promise.allSettled([complete(a,uidA,{username:'Shared_Name'}),complete(b,uidB,{username:'shared_name'})]);
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(outcomes.find(x=>x.status==='rejected').reason.status,409);
  const winner=outcomes[0].status==='fulfilled'?uidA:uidB,loser=winner===uidA?uidB:uidA;
  assert.equal((await a.usernameAvailability(loser,'SHARED_NAME')).available,false);
  assert.equal((await b.profile(loser)).onboarded,false);
  await assert.rejects(()=>a.daily(loser),{status:403});
  await complete(b,loser,{username:'another_unique_name'});assert.equal((await b.profile(loser)).onboarded,true);
});

test('PostgreSQL v9 ad migration preserves points and shares five-slot limits across instances',async t=>{
  const {configureRewardedAds,completeRewardedAd}=await import('../src/rewarded-ads.js');
  const pool=await embeddedPool();t.after(()=>pool.destroy());
  const a=await Store.open('postgresql://fixture',Date.now,{pool});
  const auth=await a.telegram({id:'90001',firstName:'Learner',replayKey:'ad-user',startParam:''}),uid=await a.authenticate(auth.token);await complete(a,uid);await a.daily(uid);
  await a.db.exec('DROP TABLE rewarded_ads');await a.db.exec('UPDATE schema_version SET version=9');
  const b=await Store.open('postgresql://fixture',Date.now,{pool});configureRewardedAds(a,'60351');configureRewardedAds(b,'60351');
  assert.equal((await b.profile(uid)).points,2600);assert.equal((await b.db.prepare('SELECT MAX(version) AS version FROM schema_version').get()).version,20);
  await a.spin(uid);const sessions=await Promise.all([a.startSpinAd(uid,auth.token),b.startSpinAd(uid,auth.token)]);assert.equal(sessions[0].id,sessions[1].id);
  const ad=sessions[0];await Promise.all([completeRewardedAd(a,uid,auth.token,{id:ad.id,completed:true}),completeRewardedAd(b,uid,auth.token,{id:ad.id,completed:true})]);
  const results=await Promise.all([a.spin(uid,{adId:ad.id,day:ad.day,slot:2},auth.token),b.spin(uid,{adId:ad.id,day:ad.day,slot:2},auth.token)]);
  assert.equal(results.filter(x=>x.awarded).length,1);assert.equal((await b.profile(uid)).spinsToday,2);
  assert.equal((await a.db.prepare('SELECT COUNT(*) AS n FROM rewarded_ads WHERE used=1').get()).n,1);
});

test('PostgreSQL v10 marketplace migration preserves existing balances and installs all new tables',async t=>{
 const pool=await embeddedPool();t.after(()=>pool.destroy());const a=await Store.open('postgresql://fixture',Date.now,{pool});
 const session=await a.sandbox(),uid=await a.authenticate(session.token);await complete(a,uid);await a.daily(uid);
 await a.db.exec('DROP TABLE market_visits,market_audit,market_redemptions,market_offers,market_completions,market_attempts,market_campaigns,market_sessions,market_invites,market_brands CASCADE');await a.db.exec('UPDATE schema_version SET version=10 WHERE version=20');
 const b=await Store.open('postgresql://fixture',Date.now,{pool});assert.equal((await b.profile(uid)).points,2600);assert.equal((await b.db.prepare('SELECT MAX(version) AS version FROM schema_version').get()).version,20);assert.equal((await b.db.prepare('SELECT COUNT(*) AS count FROM market_redemptions').get()).count,0);
});

test('analytics aggregates execute on PostgreSQL and remain admin-only',async t=>{
 const pool=await embeddedPool();t.after(()=>pool.destroy());const store=await Store.open('postgresql://fixture',()=>Date.parse('2026-11-20T12:00:00Z'),{pool});
 const analytics=new Analytics(store);const report=await analytics.report({role:'admin'});assert.equal(report.base.total,0);assert.equal(report.timeline.length,1);await assert.rejects(()=>analytics.report({role:'brand'}),{status:403});
});

test('PostgreSQL persists hashed administrator credentials and rotates sessions',async t=>{
 const pool=await embeddedPool();t.after(()=>pool.destroy());const store=await Store.open('postgresql://fixture',Date.now,{pool});
 const market=new AdminMarket(store,'postgres-admin-key-12345678901234567890');market.adminAuth=new AdminAuth(market);await market.adminAuth.initialize();
 const old=await market.login(market.adminKey),actor=await market.auth(old);
 const token=await market.adminAuth.setup(actor,{username:'owner',password:'temporary-password-123'});assert.equal(await market.auth(old),null);
 const current=await market.auth(token);assert.equal(current.must_change,true);
 const changed=await market.adminAuth.change(current,{currentPassword:'temporary-password-123',password:'replacement-password-456'});assert.equal(await market.auth(token),null);assert.equal((await market.auth(changed)).must_change,false);
 await assert.rejects(()=>market.login(market.adminKey),{status:401});
});

test('PostgreSQL user audit history merges records and searches safely',async t=>{
 const pool=await embeddedPool();t.after(()=>pool.destroy());const store=await Store.open('postgresql://fixture',Date.now,{pool}),market=new AdminMarket(store),audit=new UserAudit(store,market);await audit.initialize();
 const auth=await store.telegram({id:'893442',firstName:'Audit member',replayKey:'audit-pg',startParam:''}),uid=await store.authenticate(auth.token);await complete(store,uid);await store.daily(uid);
 await audit.record({uid,method:'POST',path:'/api/daily',status:200,ip:'2001:db8::1',agent:'iPhone'});
 const report=await audit.detail({role:'admin'},new URLSearchParams({id:uid}));assert.equal(report.ips[0].ip,'2001:db8::1');assert.equal((await audit.team({role:'admin'},new URLSearchParams({id:uid}))).counts.total,0);assert(report.history.some(x=>x.category==='Reward'));assert.equal((await audit.search({role:'admin'},new URLSearchParams('q=893442'))).users.length,1);
});


test('PostgreSQL leaderboard migration enables untouched defaults and preserves opt-outs', async t => {
 const pool=await embeddedPool();t.after(()=>pool.destroy());
 const a=await Store.open('postgresql://fixture',Date.now,{pool});
 const uid=await a.authenticate((await a.sandbox()).token);
 const other=await a.authenticate((await a.sandbox()).token);
 assert.equal((await a.profile(uid)).settings.leaderboard,true);
 await a.db.exec('UPDATE preferences SET leaderboard=0');
 await a.updateSettings(other,{theme:'dark',reduceMotion:false,hideBalance:false,timeZone:'local',leaderboard:false,revision:0});
 await a.db.exec('UPDATE schema_version SET version=16');
 const b=await Store.open('postgresql://fixture',Date.now,{pool});
 assert.equal((await b.profile(uid)).settings.leaderboard,true);
 assert.equal((await b.profile(other)).settings.leaderboard,false);
 await b.updateSettings(uid,{theme:'dark',reduceMotion:false,hideBalance:false,timeZone:'local',leaderboard:false,revision:0});
 const c=await Store.open('postgresql://fixture',Date.now,{pool});
 assert.equal((await c.profile(uid)).settings.leaderboard,false);
});

test('PostgreSQL social task claims survive restart and concurrent retries award once',async t=>{
 const {socialAction,socialTasks}=await import('../src/social-tasks.js');
 const pool=await embeddedPool();t.after(()=>pool.destroy());
 const a=await Store.open('postgresql://fixture',Date.now,{pool});
 const uid=await a.authenticate((await a.sandbox()).token);await complete(a,uid);
 const taskId=socialTasks[0].id;await socialAction(a,uid,{taskId});
 const b=await Store.open('postgresql://fixture',Date.now,{pool});
 assert((await b.profile(uid)).startedSocialTaskIds.includes(taskId));
 const results=await Promise.all([socialAction(a,uid,{taskId,confirmed:true},true),socialAction(b,uid,{taskId,confirmed:true},true)]);
 assert.equal(results.reduce((n,r)=>n+r.awarded,0),500);
 assert.deepEqual((await b.profile(uid)).completedSocialTaskIds,[taskId]);
});

test('PostgreSQL daily team spin bonus requires five spins and persists one credit per friend/day',async t=>{
 const {awardReferralSpinDay}=await import('../src/referral-rewards.js');
 const pool=await embeddedPool();t.after(()=>pool.destroy());const now=Date.parse('2026-11-21T12:00:00Z');
 const a=await Store.open('postgresql://fixture',()=>now,{pool});
 const ownerAuth=await a.telegram({id:'99501',firstName:'Owner',replayKey:'owner-team-spin',startParam:''});
 const owner=await a.authenticate(ownerAuth.token);await complete(a,owner);
 const auth=await a.telegram({id:'99502',firstName:'Friend',replayKey:'friend-team-spin',startParam:'ref_'+ownerAuth.profile.referralCode});
 const uid=await a.authenticate(auth.token);await complete(a,uid);
 const day='2026-11-21';
 for(let slot=1;slot<=5;slot++){
  if(slot===5)assert.equal(await a.tx(()=>awardReferralSpinDay(a,uid,day)),false);
  await a.db.prepare('INSERT INTO spin_claims(user_id,day,slot,points,event_key) VALUES(?,?,?,?,?)').run(uid,day,slot,25,`spin:${uid}:${day}:${slot}`);
 }
 const b=await Store.open('postgresql://fixture',()=>now,{pool});
 await Promise.all([a.tx(()=>awardReferralSpinDay(a,uid,day)),b.tx(()=>awardReferralSpinDay(b,uid,day))]);
 assert.equal((await b.profile(owner)).referralRewards.spinBonusPoints,100);
 assert.equal(await a.tx(()=>awardReferralSpinDay(a,uid,'2026-11-20')),false);
});

test('broadcast queue persists in PostgreSQL and reports deliveries',async t=>{
 const {Broadcasts}=await import('../src/broadcasts.js');
 const pool=await embeddedPool();t.after(()=>pool.destroy());
 const store=await Store.open('postgresql://fixture',Date.now,{pool});
 const actor={role:'admin'},market=new AdminMarket(store);
 const broadcasts=new Broadcasts(store,market,{botToken:'test',origin:'https://example.com',fetcher:async()=>({json:async()=>({ok:true})})});
 await broadcasts.initialize();await broadcasts.initialize();
 await setSubscription(store,'12345',true);
 await broadcasts.create(actor,{message:'Hello from admin',requestKey:'pg-broadcast-request-001'});
 assert.equal((await broadcasts.report(actor)).history[0].pending,1);
 assert.equal((await broadcasts.process(actor)).history[0].sent,1);
});

test('one-time notification migration restores defaults, separates delivery blocks and preserves explicit opt-outs',async t=>{
 const {migrateNotificationDefaults,notificationSettings}=await import('../src/notifications.js');
 const pool=await embeddedPool();t.after(()=>pool.destroy());const store=await Store.open('postgresql://fixture',()=>1795900000000,{pool});
 const audit=new UserAudit(store,new AdminMarket(store));await audit.initialize();
 const ids=[];for(let n=1;n<=3;n++){const a=await store.telegram({id:String(8800+n),firstName:'Member',startParam:'',replayKey:'preference-'+n});ids.push(await store.authenticate(a.token));}
 await store.db.prepare("UPDATE telegram_subscribers SET enabled=0 WHERE telegram_id='8801'").run();
 await notificationSettings(store,ids[1],false);
 await store.db.prepare("DELETE FROM telegram_subscribers WHERE telegram_id='8803'").run();
 await migrateNotificationDefaults(store);
 const restored=await notificationSettings(store,ids[0]);assert.equal(restored.enabled,true);assert.equal(restored.deliveryAvailable,false);
 assert.equal((await notificationSettings(store,ids[1])).enabled,false);assert.equal((await notificationSettings(store,ids[2])).enabled,true);
 await notificationSettings(store,ids[2],false);await migrateNotificationDefaults(store);assert.equal((await notificationSettings(store,ids[2])).enabled,false);
});
