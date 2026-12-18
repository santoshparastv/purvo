import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../src/store.js';
import {complete} from './helpers.js';
import {Christmas,start,end} from '../src/christmas.js';
import {PGlite} from '@electric-sql/pglite';
const admin={role:'admin'};
for(const pg of [false,true])test('Christmas UTC streak, referral, review and exactly-once credits '+(pg?'PG':'SQLite'),async t=>{
 let now=start-1;
 const pool=pg?await embeddedPool():null;
 const s=await Store.open(pg?'postgresql://fixture':':memory:',()=>now,pool?{pool}:{});
 t.after(async()=>{await s.close();await pool?.destroy();});
 const c=new Christmas(s,{live:true});
 await c.initialize();
 await s.db.exec(`INSERT INTO winter_config VALUES(1,'2000,190');
 CREATE TABLE ton_earnings(event_key TEXT PRIMARY KEY,user_id TEXT,network TEXT,amount TEXT,source TEXT,created_at BIGINT);`);
 await c.initialize();
 async function user(id){
  const token=await s.telegram({id,firstName:'Tester',replayKey:id,startParam:''});
  const uid=await s.authenticate(token.token);
  await complete(s,uid);return uid;
 }
 const uid=await user('80001');
 await assert.rejects(c.run(uid,'join'));
 now=start;
 const state=await c.run(uid,'join');
 assert(state.joined);assert(!('budget' in state));assert(!('limit' in state));
 await assert.rejects(c.run(uid,'submit',{code:'TEST'}));
 await assert.rejects(c.admin({role:'partner'}));
 await c.admin(admin,{url:'https://example.org/'});
 assert.equal((await c.run(uid,'submit',{code:'TEST'})).review,'pending');
 const friend=await user('80002');
 await s.db.prepare('UPDATE users SET referrer_id=? WHERE id=?').run(uid,friend);
 await c.run(friend,'join');
 await assert.rejects(c.run(friend,'submit',{code:'test'}));
 const decision={uid,submitted:now,review:'approved'};
 await c.admin(admin,decision);
 await assert.rejects(c.admin(admin,decision));
 async function daily(id){
  for(const [i,k] of ['daily','spin','spin','spin','spin','spin','social'].entries())await s.grant(id,'winter-test:'+id+now+i,k,1);
 }
 await daily(friend);
 await daily(uid);
 for(let i=2;i<=8;i++){now=start+86400000*i;await daily(uid);}
 const result=await c.run(uid);
 assert.equal(result.cycles,1);
 assert.deepEqual(result.boxes.map(b=>b.kind).sort(),['bonus','cycle','friend']);
 assert(result.boxes.every(b=>b.amount===null));
 const before=await s.db.prepare('SELECT id,amount FROM winter_boxes WHERE uid=? ORDER BY id').all(uid);
 await c.run(friend,'submit',{code:'NEXT'});
 const current=await c.admin(admin);
 const updated={...current.settings,start:start-86400000,end:end-86400000,days:4,spins:3,
  odds:{...current.settings.odds,cycle:[[0.001,80],[0.002,19],[0.003,1]],bonus:[[0.004,80],[0.005,19],[0.006,1]]}};
 await c.admin(admin,{url:current.url,settings:updated,revision:current.revision});
 assert.equal((await c.run(uid)).cycles,1);
 assert.equal((await c.run(friend)).review,'pending');
 await c.admin(admin,{uid:friend,submitted:now,review:'approved'});
 const newBox=await s.db.prepare("SELECT amount FROM winter_boxes WHERE uid=? AND kind='bonus'").get(friend);
 assert([4000000,5000000,6000000].includes(newBox.amount));
 assert.deepEqual(await s.db.prepare('SELECT id,amount FROM winter_boxes WHERE uid=? ORDER BY id').all(uid),before);
 now=end;
 await assert.rejects(c.run(uid,'submit',{code:'another'}));
 for(const {id} of result.boxes){
  await assert.rejects(c.run(friend,'open',{id}));
  await Promise.all([c.run(uid,'open',{id}),c.run(uid,'open',{id})]);
 }
 assert.equal((await s.db.prepare("SELECT * FROM ton_earnings WHERE network='-239'").all()).length,2);
 assert.equal((await s.db.prepare("SELECT * FROM ledger WHERE type='christmas'").all()).length,1);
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

test('Christmas editor persists UTC settings, enforces permissions, budget, odds and participant protections',async t=>{
 const s=await Store.open(':memory:',()=>start);
 t.after(()=>s.close());
 const c=new Christmas(s,{live:true,config:'2000,190'});
 await c.initialize();
 const {settings,revision,tasks}=await c.admin(admin);
 const save=(patch,rev=revision)=>c.admin(admin,{settings:{...settings,...patch},url:'https://example.org/signup',revision:rev});
 await assert.rejects(c.admin({role:'brand'},{settings,revision}),/Admin/);
 await assert.rejects(save({days:2}),/budget/);
 await assert.rejects(save({odds:{...settings.odds,cycle:[[1,20],[2,30],[3,40]]}}),/100%/);
 await assert.rejects(save({end:start}),/UTC/);
 const result=await save({title:'New challenge',notice:'Test update',spins:3,registration:false,featured:tasks[1].id});
 await assert.rejects(save({}),/Refresh/);
 const {token}=await s.telegram({id:'80009',firstName:'Editor',replayKey:'winter-edited',startParam:''});
 const uid=await s.authenticate(token);
 await complete(s,uid);
 await assert.rejects(c.run(uid,'join'),/paused/);
 await save({...result.settings,registration:true},result.revision);
 const state=await c.run(uid,'join');
 assert.equal(state.title,'New challenge');assert.equal(state.spins,3);
 assert.equal(state.task.id,tasks[1].id);assert.equal(state.url,'https://example.org/signup');
 assert.equal(state.notice,'Test update');assert(!('budget' in state));
 await assert.rejects(save({days:1},2),/budget/);
 const next=await save({...result.settings,spins:4,days:5,repeat:false,referrals:false,start:start-86400000,end:end-86400000,notice:'Updated after joining'},2);
 assert.equal(next.joined,1);
 const changed=await c.run(uid);
 assert.equal(changed.spins,4);assert.equal(changed.days,5);
 assert.equal(changed.start,start-86400000);assert.equal(changed.end,end-86400000);
 assert.equal(changed.repeat,false);assert.equal(changed.referrals,false);
 assert.equal((await c.run(uid)).notice,'Updated after joining');
 await save({...next.settings,start:start-86400000,end:start},next.revision);
 assert.equal((await c.run(uid)).phase,'closed');
});
