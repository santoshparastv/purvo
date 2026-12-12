import {socialTasks,socialAction} from '../src/social-tasks.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../src/store.js';
import {Challenge,CHALLENGE} from '../src/challenge.js';
import {complete} from './helpers.js';
import {PGlite} from '@electric-sql/pglite';
async function setup(t,pg=false){let now=CHALLENGE.start+3600000;const pool=pg?await embeddedPool():null;const store=await Store.open(pg?'postgresql://fixture':':memory:',()=>now,pool?{pool}:{});t.after(async()=>{await store.close();if(pool)await pool.destroy();});const c=new Challenge(store);await c.initialize();let n=0;const user=async(ref=null)=>{const a=await store.telegram({id:String(4000+(++n)),firstName:'Member',replayKey:'challenge-'+n,startParam:''});const uid=await store.authenticate(a.token);await complete(store,uid);if(ref)await store.db.prepare('UPDATE users SET referrer_id=? WHERE id=?').run(ref,uid);return uid;};return {store,c,user,time:v=>now=v};}
const actor={role:'admin'},partner={title:'Community Partner',url:'https://example.org/signup'};
for(const pg of [false,true])test(`explicit reward approval qualifies only its registered member without changing progress (${pg?'PostgreSQL':'SQLite'})`,async t=>{
 const {c,user,store}=await setup(t,pg);await c.configure(actor,partner);const uid=await user(),other=await user();await c.join(uid);await c.join(other);const before=await c.status(uid);
 await store.db.prepare('INSERT INTO challenge_reward_approvals VALUES(?,?,?,?,?)').run(CHALLENGE.id,uid,1,'Explicit owner approval',CHALLENGE.start+1000);
 const approved=await c.status(uid);assert.equal(approved.adminApproved,true);assert.equal(approved.requirementsMet,true);assert.equal(approved.status,'Qualified · reward pending');assert.deepEqual(approved.progress,before.progress);assert.equal((await c.status(other)).requirementsMet,false);
 const unregistered=await user();await store.db.prepare('INSERT INTO challenge_reward_approvals VALUES(?,?,?,?,?)').run(CHALLENGE.id,unregistered,1,'Fixture',CHALLENGE.start+1000);assert.equal((await c.status(unregistered)).requirementsMet,false);
});
for(const pg of [false,true])test(`admin can correct task URL after submissions and closure without changing signup records (${pg?'PostgreSQL':'SQLite'})`,async t=>{
 const {c,user,store,time}=await setup(t,pg);await c.configure(actor,partner);
 const first=await user(),second=await user();await c.join(first);
 await c.submit(first,{code:'registered-first'});await c.submit(second,{code:'registered-second'});
 await c.review(actor,{userId:first,status:'verified',note:'Verified against partner registration'});
 const before=await store.db.prepare('SELECT * FROM challenge_signups ORDER BY user_id').all();
 const progress=(await c.status(first)).progress;
 await c.configure(actor,{...partner,url:'https://example.org/new-signup'});
 time(CHALLENGE.end+1);
 await c.configure(actor,{title:'Updated task name',url:'https://example.org/corrected-link'});
 const state=await c.status(first);
 assert.equal(state.partner.url,'https://example.org/corrected-link');
 assert.equal(state.partner.title,'Updated task name');
 assert.deepEqual(state.progress,progress);
 assert.deepEqual(await store.db.prepare('SELECT * FROM challenge_signups ORDER BY user_id').all(),before);
 await assert.rejects(c.configure({role:'brand'},{...partner,url:'https://example.org/other'}),{status:403});
 await assert.rejects(c.configure(actor,{...partner,url:'javascript:alert(1)'}),{status:400});
 await assert.rejects(c.configure(actor,{...partner,title:'x'}),{status:400});
 await assert.rejects(c.submit(second,{code:'late-submission'}),{status:409});
});
for(const pg of [false,true])test(`challenge dates, authentication and idempotent reservation (${pg?'PostgreSQL':'SQLite'})`,async t=>{const {c,user,time,store}=await setup(t,pg),uid=await user();time(CHALLENGE.start-1);await assert.rejects(c.join(uid),{status:409});time(CHALLENGE.start);await assert.rejects(c.join(uid),{status:409});await assert.rejects(c.configure({role:'brand'},partner),{status:403});await c.configure(actor,partner);assert.equal((await c.interestStatus(uid)).joined,false);await Promise.all([c.join(uid),c.join(uid)]);assert.equal((await c.interestStatus(uid)).joined,true);assert.equal((await c.status(uid)).remaining,9999);assert.equal((await store.db.prepare('SELECT COUNT(*) AS n FROM challenge_entries').get()).n,1);const second=await user();time(CHALLENGE.end);await assert.rejects(c.join(second),{status:409});assert.equal((await c.status(uid)).joined,true);});
test('qualification uses activity and referrals without requiring Partner verification',async t=>{const {c,user,store}=await setup(t),uid=await user();await c.configure(actor,partner);await c.join(uid); // Write immutable fixture events with explicit campaign times.
 async function records(id,days,spins){for(let d=0;d<days;d++)await store.db.prepare('INSERT INTO ledger(user_id,event_key,type,points,knowledge,created_at) VALUES(?,?,?,?,0,?)').run(id,`d:${id}:${d}`,'daily',100,CHALLENGE.start+(d+1)*86400000);for(let n=0;n<spins;n++)await store.db.prepare('INSERT INTO ledger(user_id,event_key,type,points,knowledge,created_at) VALUES(?,?,?,?,0,?)').run(id,`s:${id}:${n}`,'spin',25,CHALLENGE.start+(Math.floor(n/5)+1)*86400000);}
 await records(uid,7,35);const friends=[];for(let n=0;n<5;n++)friends.push(await user(uid));
 for(let n=0;n<3;n++){await records(friends[n],3,10);await c.submit(friends[n],{code:'partner-'+n});}
 assert.equal((await c.status(uid)).progress.qualified,3);assert.equal((await c.status(uid)).requirementsMet,true);
 for(let n=0;n<3;n++)await c.review(actor,{userId:friends[n],status:'verified',note:'Partner registration record '+n});
 let r=await c.status(uid);assert.equal(r.progress.qualified,3);assert.equal(r.requirementsMet,true);await c.submit(uid,{code:'partner-owner'});await c.review(actor,{userId:uid,status:'verified',note:'Partner registration record owner'});r=await c.status(uid);assert.equal(r.requirementsMet,true);assert.equal(r.payoutReady,false);assert.equal(r.status,'Reward pending');await assert.rejects(c.submit(friends[4],{code:'partner-owner'}),{status:409});await c.configure(actor,partner);await c.configure(actor,{...partner,title:'Updated Partner'});assert.equal((await c.status(uid)).requirementsMet,true);
});
test('all places reserved cannot oversubscribe',async t=>{const {c,user,store}=await setup(t);await c.configure(actor,partner);const uid=await user();const original=store.db.prepare.bind(store.db);store.db.prepare=sql=>sql==='SELECT COUNT(*) AS n FROM challenge_entries WHERE campaign=?'?{get:async()=>({n:10000})}:original(sql);await assert.rejects(c.join(uid),{status:409});assert.equal((await original('SELECT COUNT(*) AS n FROM challenge_entries').get()).n,0);});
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

for(const pg of [false,true])test(`extension counts new progress only for original entrants (${pg?'PostgreSQL':'SQLite'})`,async t=>{
 const {c,user,time,store}=await setup(t,pg);await c.configure(actor,partner);const uid=await user();await c.join(uid);
 time(CHALLENGE.enrollmentEnd);const newcomer=await user();await assert.rejects(c.join(newcomer),{status:409});await c.join(uid);
 assert.equal((await c.status(uid)).enrollmentClosed,true);assert.equal((await c.status(uid)).phase,'active');
 assert.equal(new Date(CHALLENGE.end).toISOString(),'2026-12-17T18:30:00.000Z');
 const record=async(id,days,spins)=>{for(let day=0;day<days;day++){const at=CHALLENGE.enrollmentEnd+day*86400000+1000;await store.db.prepare('INSERT INTO ledger(user_id,event_key,type,points,knowledge,created_at) VALUES(?,?,?,?,0,?)').run(id,`ext-d:${id}:${day}`,'daily',100,at);for(let spin=0;spin<spins;spin++)await store.db.prepare('INSERT INTO ledger(user_id,event_key,type,points,knowledge,created_at) VALUES(?,?,?,?,0,?)').run(id,`ext-s:${id}:${day}:${spin}`,'spin',250,at);}};
 await record(uid,7,5);for(let i=0;i<5;i++){const friend=await user(uid);if(i<3)await record(friend,3,5);}
 time(CHALLENGE.end-1);let state=await c.status(uid);assert.equal(state.progress.referrals,5);assert.equal(state.progress.qualified,3);assert.equal(state.requirementsMet,true);assert.equal(state.signup,null);
 assert.equal((await c.status(newcomer)).requirementsMet,false);
 time(CHALLENGE.end);const late=await user(uid);await record(late,3,5);state=await c.status(uid);assert.equal(state.progress.referrals,5);assert.equal(state.phase,'ended');assert.equal(state.requirementsMet,true);await assert.rejects(c.join(newcomer),{status:409});
});

for(const pg of [false,true])test(`interest requires today's daily and all social tasks, persists once without reserving a place (${pg?'PostgreSQL':'SQLite'})`,async t=>{
 const {c,user,time,store}=await setup(t,pg);time(CHALLENGE.start-2*86400000);const uid=await user();
 await assert.rejects(c.registerInterest(uid),{status:409});await store.daily(uid);
 await assert.rejects(c.registerInterest(uid),{status:409});
 for(const task of socialTasks){await socialAction(store,uid,{taskId:task.id});await socialAction(store,uid,{taskId:task.id,confirmed:true},true);}
 let state=await c.interestStatus(uid);assert.equal(state.canRegister,true);
 time(CHALLENGE.start-86400000);await assert.rejects(c.registerInterest(uid),{status:409});await store.daily(uid);
 await Promise.all([c.registerInterest(uid),c.registerInterest(uid)]);
 state=await c.interestStatus(uid);assert.equal(state.interested,true);assert.equal((await c.status(uid)).joined,false);assert.equal((await c.status(uid)).remaining,10000);
 const report=await c.report(actor);assert.equal(report.interestCount,1);assert.equal(report.interestedUsers[0].user_id,uid);
 time(CHALLENGE.start);assert.equal((await c.interestStatus(uid)).phase,'active');assert.equal((await c.interestStatus(uid)).interested,true);
 const second=await user();await assert.rejects(c.registerInterest(second),{status:409});
});

for(const pg of [false,true])test(`admin participants include joins after launch without interest or Partner submission (${pg?'PostgreSQL':'SQLite'})`,async t=>{
 const {c,user,time,store}=await setup(t,pg);await c.configure(actor,partner);
 const first=await user();await c.join(first);time(CHALLENGE.start+86400000);const second=await user();await c.join(second);
 const r=await c.report(actor);assert.equal(r.interestCount,0);assert.equal(r.submissions.length,0);assert.equal(r.participantCount,2);assert.equal(r.participants[0].user_id,second);assert.equal(Number(r.participants[0].joined_at),CHALLENGE.start+86400000);assert.equal(r.participants[1].user_id,first);
 await assert.rejects(c.report({role:'brand'}),{status:403});
 const original=store.db.prepare.bind(store.db);store.db.prepare=sql=>sql==='SELECT COUNT(*) AS n FROM challenge_entries WHERE campaign=?'?{get:async()=>({n:102})}:original(sql);
 const page=await c.report(actor,new URLSearchParams('page=2'));assert.equal(page.participantPage,2);assert.equal(page.participantPages,2);assert.equal(page.participants.length,0);
 assert.equal((await c.report(actor,new URLSearchParams('page=invalid'))).participantPage,1);
});
