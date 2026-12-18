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
