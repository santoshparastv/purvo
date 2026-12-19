import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {Store} from '../src/store.js';
import {complete} from './helpers.js';
import {queueCheckinReminders,verifyReminderCron} from '../src/checkin-reminders.js';
import {setSubscription,flushNotifications} from '../src/notifications.js';
const DAY=86400000;
async function embeddedPool(){const engine=new PGlite();let tail=Promise.resolve();const query=async(sql,values)=>{if(!values&&sql.includes('CREATE TABLE'))return engine.exec(sql);const r=await engine.query(sql,values);for(const f of r.fields||[])if([20,1700].includes(f.dataTypeID))for(const row of r.rows)if(row[f.name]!==null)row[f.name]=Number(row[f.name]);return {...r,rowCount:r.affectedRows};};const connect=async()=>{const prior=tail;let release;tail=new Promise(r=>release=r);await prior;return {query,release};};return {connect,query:async(...a)=>{const c=await connect();try{return await c.query(...a);}finally{c.release();}},end:async()=>{},destroy:()=>engine.close()};}
for(const pg of [false,true])test(`daily reminders select inactive opted-in users, deduplicate, and skip returned users (${pg?'Postgres':'SQLite'})`,async t=>{
 let now=Date.parse('2026-11-27T10:00:00Z');const pool=pg?await embeddedPool():null;const s=await Store.open(pg?'postgresql://fixture':':memory:',()=>now,pool?{pool}:{});t.after(async()=>{await s.close();if(pool)await pool.destroy();});let id=2000;
 async function user(enabled=true){const a=await s.telegram({id:String(++id),firstName:'Member',replayKey:String(id),startParam:''}),uid=await s.authenticate(a.token);await complete(s,uid);await setSubscription(s,String(id),enabled);return {uid,tid:String(id)};}
 const inactive=await user(),returned=await user(),optedOut=await user(false),recent=await user();
 await s.daily(inactive.uid);await s.daily(returned.uid);await s.daily(optedOut.uid);now+=DAY-1;assert.equal((await queueCheckinReminders(s)).queued,0);
 now+=2*3600000;await s.daily(recent.uid);const queued=await Promise.all([queueCheckinReminders(s),queueCheckinReminders(s)]);assert.equal(queued.reduce((n,r)=>n+r.queued,0),2);
 await s.daily(returned.uid);const sent=[];await flushNotifications({store:s,botToken:'test',origin:'https://pruvo.example',limit:10,fetcher:async(url,opts)=>{sent.push(JSON.parse(opts.body));return {json:async()=>({ok:true})};}});
 assert.deepEqual(sent.map(x=>String(x.chat_id)),[inactive.tid]);assert.match(sent[0].text,/today’s tPRU/);assert.equal(sent[0].reply_markup.inline_keyboard[0][0].text,'Open PRUVO');assert.equal((await queueCheckinReminders(s)).queued,0);
 now+=DAY;await queueCheckinReminders(s);now+=DAY;const before=sent.length;await flushNotifications({store:s,botToken:'test',origin:'https://pruvo.example',limit:20,fetcher:async()=>{sent.push({});return {json:async()=>({ok:true})};}});assert.equal(sent.length,before);
});
test('scheduler rejects missing and forged secrets',()=>{const secret='x'.repeat(64);assert.throws(()=>verifyReminderCron(undefined,secret),{status:401});assert.throws(()=>verifyReminderCron('Bearer bad',secret),{status:401});assert.throws(()=>verifyReminderCron('Bearer '+secret,''),{status:401});assert.doesNotThrow(()=>verifyReminderCron('Bearer '+secret,secret));});

for(const pg of [false,true])test(`personal progress reminders refresh before delivery and expire (${pg?'Postgres':'SQLite'})`,async t=>{
 const {Challenge,CHALLENGE}=await import('../src/challenge.js');
 const {queueProgressReminders}=await import('../src/progress-reminders.js');
 let now=CHALLENGE.start+DAY+12*3600000;const pool=pg?await embeddedPool():null;
 const s=await Store.open(pg?'postgresql://fixture':':memory:',()=>now,pool?{pool}:{});t.after(async()=>{await s.close();if(pool)await pool.destroy();});
 await new Challenge(s).initialize();let n=9000;
 async function member(enabled=true,joined=true){const a=await s.telegram({id:String(++n),firstName:'Member',replayKey:String(n),startParam:''}),uid=await s.authenticate(a.token);await complete(s,uid);await setSubscription(s,String(n),enabled);if(joined)await s.db.prepare('INSERT INTO challenge_entries VALUES(?,?,?)').run(CHALLENGE.id,uid,now);return uid;}
 const first=await member(),done=await member();await member(false);await member(true,false);
 const queued=await Promise.all([queueProgressReminders(s),queueProgressReminders(s)]);assert.equal(queued.reduce((a,b)=>a+b.progressQueued,0),2);
 await s.daily(first);await s.daily(done);
 for(let i=0;i<5;i++)await s.grant(done,`spin:${i}`,'spin',250);
 const sent=[];await flushNotifications({store:s,botToken:'test',origin:'https://pruvo.example',limit:20,fetcher:async(url,opts)=>{sent.push(JSON.parse(opts.body));return {json:async()=>({ok:true})};}});
 assert.equal(sent.length,1);assert.match(sent[0].text,/Check-in days: 1\/7/);assert.doesNotMatch(sent[0].text,/Check in today|TON|partner|qualif|signup/i);assert.match(sent[0].text,/Finish 5 more spins/);assert.equal(sent[0].reply_markup.inline_keyboard[0][0].web_app.url,'https://pruvo.example/#tasks');
 assert.equal((await queueProgressReminders(s)).progressQueued,0);
 now+=DAY;await queueProgressReminders(s);now+=DAY;await flushNotifications({store:s,botToken:'test',origin:'https://pruvo.example',limit:20,fetcher:async()=>{throw Error('Expired progress must not send');}});
 assert.equal((await s.db.prepare("SELECT COUNT(*) AS n FROM telegram_outbox WHERE status='pending'").get()).n,0);
 now=CHALLENGE.end;assert.equal((await queueProgressReminders(s)).progressQueued,0);
});

test('progress copy suppresses completed goals and uses only pending daily actions',async()=>{
 const {progressMessage}=await import('../src/progress-reminders.js');const base=Date.parse('2026-11-30T00:00:00Z'),rows=[];
 for(let d=0;d<7;d++){rows.push({type:'daily',created_at:base+d*DAY});for(let i=0;i<5;i++)rows.push({type:'spin',created_at:base+d*DAY});}
 assert.equal(progressMessage(rows,base+8*DAY),null);
});

for(const pg of [false,true])test(`admin reminder reports isolate reminder deliveries, filter and paginate (${pg?'Postgres':'SQLite'})`,async t=>{
 const {reminderReport}=await import('../src/reminder-reports.js');
 const now=Date.parse('2026-12-02T12:00:00Z'),pool=pg?await embeddedPool():null,s=await Store.open(pg?'postgresql://fixture':':memory:',()=>now,pool?{pool}:{});
 t.after(async()=>{await s.close();if(pool)await pool.destroy();});await setSubscription(s,'12345',true);
 for(let i=0;i<53;i++)await s.db.prepare('INSERT INTO telegram_outbox(event_key,telegram_id,body,status,attempts,retry_at,created_at) VALUES(?,?,?,?,?,?,?)').run(`activity-progress:2026-12-02:${i}`,'12345','Personal progress',i===0?'sent':i===1?'cancelled':'pending',i===2?5:1,now,now);
 await s.db.prepare('INSERT INTO telegram_outbox(event_key,telegram_id,body,retry_at,created_at) VALUES(?,?,?,?,?)').run('referral:1','12345','Other',now,now);
 await assert.rejects(()=>reminderReport(s,{role:'brand'}),{status:403});await assert.rejects(()=>reminderReport(s,{role:'admin'},new URLSearchParams({date:'2026-02-31'})),{status:400});
 const r=await reminderReport(s,{role:'admin'});assert.equal(r.total,53);assert.equal(r.entries.length,50);assert.equal(r.pages,2);assert.deepEqual(r.summary,{date:'2026-12-02',total:53,sent:1,pending:50,failed:1,skipped:1});
 assert.equal((await reminderReport(s,{role:'admin'},new URLSearchParams({page:'2'}))).entries.length,3);
 const failed=await reminderReport(s,{role:'admin'},new URLSearchParams({status:'failed'}));assert.equal(failed.total,1);assert.match(failed.entries[0].note,/not recorded/);
 assert.equal((await reminderReport(s,{role:'admin'},new URLSearchParams({type:'checkin'}))).total,0);
});

import {Christmas,start as winterStart,end as winterEnd} from '../src/christmas.js';
import {christmasMessage,queueChristmasReminders} from '../src/christmas-reminders.js';

for(const pg of [false,true])test('Christmas schedule respects preferences, refreshes progress, links correctly and expires '+(pg?'PG':'SQLite'),async t=>{
 let now=winterStart-2*DAY;
 const pool=pg?await embeddedPool():null;
 const s=await Store.open(pg?'postgresql://fixture':':memory:',()=>now,pool?{pool}:{});
 t.after(async()=>{await s.close();await pool?.destroy();});
 const campaign=new Christmas(s,{preview:true});await campaign.initialize();
 const ids=[];
 for(let i=0;i<5;i++){
  const id=String(45100+i);
  const user=await s.telegram({id,firstName:'Friend',replayKey:id,startParam:''});
  const uid=await s.authenticate(user.token);await complete(s,uid);
  await setSubscription(s,id,i!==3);ids.push(uid);
 }
 assert.equal(await queueChristmasReminders(campaign),null);
 now=winterStart+DAY/2;
 for(const uid of ids.slice(1,4))await campaign.run(uid,'join');
 await s.daily(ids[4]);
 await setSubscription(s,'45106',true);
 await setSubscription(s,'45107',true);
 await s.db.prepare("INSERT INTO telegram_delivery_state VALUES(?,1,'blocked',?)").run('45107',now);
 assert.equal((await queueChristmasReminders(campaign,{dryRun:true})).eligible,5);
 const runs=await Promise.all([queueChristmasReminders(campaign),queueChristmasReminders(campaign)]);
 assert.equal(runs.reduce((n,r)=>n+r.challengeQueued,0),5);
 for(const uid of ids.slice(1,3)){
  await s.daily(uid);
  const n=uid===ids[1]?3:5;
  for(let i=0;i<n;i++)await s.grant(uid,'spin:'+uid+i,'spin',1);
 }
 await s.grant(ids[2],'social:fixture','social',1);
 const sent=[];
 const deliver=()=>flushNotifications({store:s,christmas:campaign,botToken:'test',origin:'https://example.org',limit:12,fetcher:async(url,options)=>{
  sent.push(JSON.parse(options.body));return {json:async()=>({ok:true})};
 }});
 await deliver();
 assert.equal(sent.length,5);
 assert.match(sent.find(p=>p.chat_id===45102).text,/tasks are complete/);
 assert.match(sent.find(p=>p.chat_id===45106).text,/Complete your profile/);
 assert(!sent.some(p=>[45103,45107].includes(p.chat_id)));
 const invitation=sent.find(p=>p.chat_id===45100),progress=sent.find(p=>p.chat_id===45101);
 assert.match(invitation.text,/7 consecutive UTC days/);assert.match(invitation.text,/31 Dec at 23:59 UTC/);
 assert.match(invitation.text,/up to 5 TON/);assert.doesNotMatch(invitation.text,/10 TON|1,000|100 TON/);
 assert.equal(invitation.reply_markup.inline_keyboard[0][0].web_app.url,'https://example.org/#christmas');
 assert.match(progress.text,/2 more spins/);assert.doesNotMatch(progress.text,/check-in/);
 assert.match(progress.text,/1 social task/);
 assert.equal((await queueChristmasReminders(campaign)).challengeQueued,0);
 now+=DAY;await queueChristmasReminders(campaign);
 now=winterEnd;await deliver();assert.equal(sent.length,5);
 assert.equal(await queueChristmasReminders(campaign),null);
 assert.equal((await s.db.prepare('SELECT COUNT(*) AS n FROM winter_boxes').get()).n,0);
});

test('Christmas messages use current UTC eligibility, proof status and optional partner settings',()=>{
 const s={start:winterStart,end:winterEnd,days:7,spins:5,title:'Winter',registration:true,odds:{cycle:[[3,100]],bonus:[[8,100]]}};
 const p={joined:winterStart,boxes:0};
 const progress={earned:[],counts:{daily:1,spin:5,social:0},cycles:0,maxCycles:1,streak:6};
 const send=(person,now=winterEnd-DAY/2)=>christmasMessage(s,person,progress,now,false);
 assert.equal(send({}),null);assert.equal(send({...p,joined:null},winterEnd-6*DAY),null);
 assert.match(send({partner:true},winterEnd-7*DAY).text,/8 TON/);
 assert.match(send({...p,proof:'pending'}).text,/under review/);
 assert.equal(send({...p,proof:'approved'}).route,'tasks');
 assert.match(send({...p,boxes:2}).text,/2 Mystery Boxes/);
 assert.match(send({...p,zulti:true}).text,/invite code/);
 assert.match(send(p).text,/up to 3 TON/);
 assert.equal(send({...p,joined:null},winterStart).text.includes('8 TON'),false);
});
