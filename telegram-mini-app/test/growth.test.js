import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {Store} from '../src/store.js';
import {complete,pass} from './helpers.js';
import {streakStatus,recordActivity,referralTeam,pingReferral,DAY} from '../src/growth.js';
import {createReferralService,rememberReferral} from '../src/referrals.js';
import {setSubscription} from '../src/notifications.js';

async function fixture(t,pg=false){
 let now=Date.parse('2026-11-18T12:00:00Z'),n=0,pool;
 if(pg){
  const engine=new PGlite();let tail=Promise.resolve();
  const query=async(sql,values)=>{if(!values&&sql.includes('CREATE TABLE'))return engine.exec(sql);const r=await engine.query(sql,values);return {rows:r.rows,rowCount:r.affectedRows||r.rows.length};};
  pool={query,connect:async()=>{const before=tail;let release;tail=new Promise(r=>release=r);await before;return {query,release};},end:async()=>{},destroy:()=>engine.close()};t.after(()=>pool.destroy());
 }
 const s=await Store.open(pg?'postgresql://fixture':':memory:',()=>now,pool?{pool}:{});t.after(()=>s.close());
 const user=async(ref='')=>{const a=await s.telegram({id:String(++n),firstName:'Telegram Name',replayKey:randomUUID(),startParam:ref});const id=await s.authenticate(a.token);await complete(s,id);return {id,code:a.profile.referralCode,telegramId:String(n),profile:await s.profile(id)};};
 return {s,user,pool,advance:ms=>now+=ms};
}
for(const pg of [false,true])test(`${pg?'PostgreSQL':'SQLite'} streak claims are atomic across milestones, cycle rollover, retries and missed days`,async t=>{
 const f=await fixture(t,pg),{s}=f,u=await f.user();let earned=0;
 const other=pg?await Store.open('postgresql://fixture',s.now,{pool:f.pool}):s;
 for(let day=1;day<=37;day++){
  if(day>1)f.advance(DAY);
  const claims=await Promise.all([s.daily(u.id),other.daily(u.id),s.daily(u.id)]);
  assert.equal(claims.filter(c=>c.awarded).length,1);
  const expected=day===7||day===37?1000:day===30?5000:0;
  assert.equal(claims.reduce((n,c)=>n+c.streakBonus,0),expected);earned+=100+expected;
  assert.equal((await s.profile(u.id)).points,2500+earned);
  assert.equal((await streakStatus(s,u.id)).days,day);
 }
 f.advance(2*DAY);assert.equal((await streakStatus(s,u.id)).days,0);
 assert.equal((await s.daily(u.id)).profile.streak.days,1);
 assert.equal((await s.db.prepare("SELECT COUNT(*) AS n FROM ledger WHERE user_id=? AND type='streak'").get(u.id)).n,3);
});
test('streak uses UTC claim dates and carries existing claims without paying historical bonuses',async t=>{
 const f=await fixture(t),u=await f.user();
 for(let i=1;i<=6;i++){await f.s.grant(u.id,`daily:${u.id}:${new Date(f.s.now()).toISOString().slice(0,10)}`,'daily',100);f.advance(DAY);}
 assert.equal((await f.s.daily(u.id)).streakBonus,1000);
 f.advance(12*3600000-1);assert.equal((await f.s.daily(u.id)).awarded,false);
 f.advance(1);assert.equal((await f.s.daily(u.id)).profile.streak.days,8);
});
test('streak bonus failure rolls back the daily claim so a retry can award it once',async t=>{
 const f=await fixture(t),u=await f.user();for(let i=0;i<6;i++){await f.s.daily(u.id);f.advance(DAY);}
 await f.s.db.exec("CREATE TRIGGER reject_streak BEFORE INSERT ON ledger WHEN NEW.type='streak' BEGIN SELECT RAISE(ABORT,'streak failure'); END;");
 await assert.rejects(()=>f.s.daily(u.id),/streak failure/);assert.equal((await f.s.profile(u.id)).dailyClaimed,false);
 await f.s.db.exec('DROP TRIGGER reject_streak');assert.equal((await f.s.daily(u.id)).streakBonus,1000);
});
test('profile completion qualifies referrals without requiring a task',async t=>{
 const f=await fixture(t),owner=await f.user(),friend=await f.user('ref_'+owner.code);
 for(const [key,type] of [['campaign:x','campaign'],[`quest:${friend.id}:wallet-safety-v1`,'quest'],['spin:x','spin']])await f.s.grant(friend.id,key,type,100);
 assert.equal((await f.s.profile(owner.id)).referrals,1);
 await pass(f.s,friend.id);assert.equal((await f.s.profile(owner.id)).referrals,1);
 await f.s.grant(friend.id,'streak:fixture','streak',1000);assert.equal((await f.s.profile(owner.id)).referralRewards.sharePoints,40);
});
test('username invite is permanent, reserves its original username and accepts legacy and bot-start links',async t=>{
 const f=await fixture(t),owner=await f.user(),service=createReferralService({store:f.s,botToken:'fixture',botUsername:'pruvo_app_bot',fetcher:()=>{throw Error('offline');}});
 const first=await service.invite(owner.id);assert.equal(new URL(first.link).pathname,'/pruvo_app_bot/pruvo_app');assert.equal(new URL(first.link).searchParams.get('startapp'),'ref_u_'+owner.profile.username);
 await f.s.saveIdentity(owner.id,{fullName:'Owner Name',username:'new_username',email:'owner@example.invalid',twitter:'owner',discord:'owner',privacyAcknowledged:true,revision:owner.profile.accountRevision});
 assert.equal((await service.invite(owner.id)).link,first.link);
 const other=await f.user();assert.equal((await f.s.usernameAvailability(other.id,owner.profile.username)).available,false);
 await assert.rejects(()=>f.s.saveIdentity(other.id,{fullName:'Another User',username:owner.profile.username,email:'other@example.invalid',twitter:'other',discord:'other',privacyAcknowledged:true,revision:other.profile.accountRevision}),{status:409});
 const friend=await f.user(new URL(first.link).searchParams.get('startapp'));
 assert.equal((await f.s.db.prepare('SELECT referrer_id FROM users WHERE id=?').get(friend.id)).referrer_id,owner.id);
 const legacy=await f.user('ref_'+owner.code);assert.equal((await f.s.db.prepare('SELECT referrer_id FROM users WHERE id=?').get(legacy.id)).referrer_id,owner.id);
 await rememberReferral(f.s,'999','ref_u_'+owner.profile.username);const bot=await f.s.telegram({id:'999',firstName:'Friend',replayKey:randomUUID(),startParam:''});assert.equal((await f.s.db.prepare('SELECT referrer_id FROM users WHERE id=?').get(await f.s.authenticate(bot.token))).referrer_id,owner.id);
});
test('team privacy, inactive pings, consent, cooldown, owner cap and relationship isolation',async t=>{
 const f=await fixture(t),owner=await f.user(),stranger=await f.user(),friends=[];
 for(let i=0;i<12;i++){const u=await f.user('ref_'+owner.code);await setSubscription(f.s,u.telegramId,true);friends.push(u);}
 await pass(f.s,friends[0].id);let team=await referralTeam(f.s,owner.id);assert.equal(team.active,12);assert.equal(team.qualified,12);
 assert.ok(!JSON.stringify(team).includes('Private Name'));assert.ok(!JSON.stringify(team).includes('telegramId'));assert.ok(!JSON.stringify(team).includes('lastSeen'));
 await assert.rejects(()=>pingReferral(f.s,owner.id,{memberId:friends[0].profile.userId}),{status:409});
 f.advance(DAY+1);await recordActivity(f.s,friends[11].id);team=await referralTeam(f.s,owner.id);assert.equal(team.active,1);assert.equal(team.inactive,11);
 await assert.rejects(()=>pingReferral(f.s,stranger.id,{memberId:friends[0].profile.userId}),{status:404});
 const results=await Promise.allSettled([pingReferral(f.s,owner.id,{memberId:friends[0].profile.userId}),pingReferral(f.s,owner.id,{memberId:friends[0].profile.userId})]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 for(let i=1;i<10;i++)await pingReferral(f.s,owner.id,{memberId:friends[i].profile.userId});
 await assert.rejects(()=>pingReferral(f.s,owner.id,{memberId:friends[10].profile.userId}),{status:429});
 f.advance(DAY);await setSubscription(f.s,friends[0].telegramId,false);await assert.rejects(()=>pingReferral(f.s,owner.id,{memberId:friends[0].profile.userId}),{status:409});
 assert.equal((await f.s.db.prepare("SELECT COUNT(*) AS n FROM telegram_outbox WHERE event_key LIKE 'team-ping:%'").get()).n,10);
});
for(const pg of [false,true])test(`${pg?'PostgreSQL':'SQLite'} team and ranks return bounded pages without losing totals or own rank`,async t=>{
 const f=await fixture(t,pg),owner=await f.user();let last;
 for(let i=0;i<55;i++){
  last=await f.user('ref_'+owner.code);
  await f.s.db.prepare('UPDATE preferences SET leaderboard=1 WHERE user_id=?').run(last.id);
  await f.s.grant(last.id,'scale:'+last.id,'quest',55-i,0);
 }
 const first=await referralTeam(f.s,owner.id),next=await referralTeam(f.s,owner.id,30);
 assert.equal(first.total,55);assert.equal(first.active,55);assert.equal(first.members.length,30);assert.equal(first.nextOffset,30);
 assert.equal(next.members.length,25);assert.equal(next.nextOffset,null);assert.equal(new Set([...first.members,...next.members].map(x=>x.id)).size,55);
 const rank=await f.s.leaderboard(last.id,'all','points');assert.equal(rank.total,56);assert.equal(rank.entries.length,50);assert.equal(Number(rank.you.rank),56);assert.equal(rank.entries.some(x=>x.isYou),false);
});

for(const pg of [false,true])test(`${pg?'PostgreSQL':'SQLite'} team names hide generated usernames without changing referral aliases`,async t=>{
 const f=await fixture(t,pg),owner=await f.user(),friend=await f.user('ref_'+owner.code);
 const before=await f.s.db.prepare('SELECT alias FROM referral_aliases WHERE user_id=?').get(friend.id);
 await f.s.db.prepare('UPDATE accounts SET username=?,full_name=? WHERE user_id=?').run('user_1234567890abcdef','Anika Shah',friend.id);
 await f.s.db.prepare('UPDATE preferences SET display_name=? WHERE user_id=?').run('user_1234567890abcdef',friend.id);
 const telegramName=(await f.s.db.prepare('SELECT name FROM users WHERE id=?').get(friend.id)).name;
 let team=await referralTeam(f.s,owner.id);assert.equal(team.members[0].name,telegramName);
 assert.equal('email' in team.members[0],false);assert.equal('twitter' in team.members[0],false);
 await f.s.db.prepare('UPDATE preferences SET display_name=? WHERE user_id=?').run('Anika',friend.id);
 team=await referralTeam(f.s,owner.id);assert.equal(team.members[0].name,telegramName);
 assert.deepEqual(await f.s.db.prepare('SELECT alias FROM referral_aliases WHERE user_id=?').get(friend.id),before);
 assert.equal((await referralTeam(f.s,friend.id)).members.length,0);
});

for(const pg of [false,true])test(`${pg?'PostgreSQL':'SQLite'} ping all queues only eligible own referrals once`,async t=>{
 const {pingAllReferrals}=await import('../src/growth.js');
 const f=await fixture(t,pg),{s}=f,owner=await f.user(),other=await f.user();
 const members=[];for(let i=0;i<12;i++){const m=await f.user('ref_'+owner.code);await setSubscription(s,m.telegramId,true);members.push(m);}
 const foreign=await f.user('ref_'+other.code);await setSubscription(s,foreign.telegramId,true);
 f.advance(2*DAY);
 await recordActivity(s,members[0].id);
 await setSubscription(s,members[1].telegramId,false);
 await s.db.prepare('INSERT INTO telegram_delivery_state(telegram_id,blocked,reason,updated_at) VALUES(?,1,?,?)').run(members[2].telegramId,'blocked',s.now());
 const results=await Promise.all([pingAllReferrals(s,owner.id),pingAllReferrals(s,owner.id)]);
 assert.equal(results.reduce((n,x)=>n+x.queued,0),9);
 const rows=await s.db.prepare("SELECT telegram_id FROM telegram_outbox WHERE event_key LIKE 'team-ping:%'").all();assert.equal(rows.length,9);assert.equal(rows.some(r=>r.telegram_id===foreign.telegramId),false);
 f.advance(DAY);assert.equal((await pingAllReferrals(s,owner.id)).queued,10);
});
