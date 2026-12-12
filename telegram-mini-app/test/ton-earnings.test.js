import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {Store} from '../src/store.js';
import {CHALLENGE} from '../src/challenge.js';
import {EarnedTonWithdrawals} from '../src/ton-earnings.js';
import {complete} from './helpers.js';

for(const postgres of [false,true])test(`earned TON limits, concurrency and idempotent credit (${postgres?'PostgreSQL':'SQLite'})`,async t=>{
 let engine,pool;
 if(postgres){engine=new PGlite();let tail=Promise.resolve();const query=async(sql,values)=>{if(!values&&sql.includes('CREATE TABLE'))return engine.exec(sql);const r=await engine.query(sql,values);return {...r,rowCount:r.affectedRows};};const connect=async()=>{const prior=tail;let release;tail=new Promise(r=>release=r);await prior;return {query,release};};pool={connect,query:async(...a)=>{const c=await connect();try{return await c.query(...a);}finally{c.release();}},end:async()=>{}};}
 let now=CHALLENGE.end-1000,qualified=false;
 const s=await Store.open(postgres?'postgresql://fixture':':memory:',()=>now,postgres?{pool}:{});t.after(async()=>{await s.close();await engine?.close();});
 const auth=await s.telegram({id:'987654321',firstName:'Test',replayKey:'earnings',startParam:''});const uid=await s.authenticate(auth.token);await complete(s,uid);
 const wallet={network:'mainnet',chain:'-239',status:async()=>({connected:true,networkMatches:true,address:'0:'+'22'.repeat(32)}),rpc:async()=>[]};
 const service=new EarnedTonWithdrawals(s,{status:async()=>({requirementsMet:qualified})},wallet,{treasury:'0:'+'11'.repeat(32)});await service.initialize();
 assert.equal((await service.status(uid)).available,'0');await assert.rejects(service.request(uid,{amount:'0.1',requestKey:'before-close-123456'}),{status:403});
 qualified=true;await Promise.all([service.status(uid),service.status(uid)]);
 assert.equal((await service.status(uid)).available,'1');assert.equal((await s.db.prepare('SELECT COUNT(*) AS n FROM ton_earnings').get()).n,1);
 now=CHALLENGE.end+1000;await service.status(uid);assert.equal((await service.status(uid)).available,'1');assert.equal((await s.db.prepare('SELECT COUNT(*) AS n FROM ton_earnings').get()).n,1);
 await s.db.prepare('INSERT INTO ton_earnings VALUES(?,?,?,?,?,?)').run('other-earned',uid,'-239','2000000000','test-fixture',now);
 assert.equal((await service.status(uid)).available,'3');
 await assert.rejects(service.request(uid,{amount:'3.000000001',requestKey:'excess-test-123456'}),{status:400});
 const results=await Promise.allSettled([service.request(uid,{amount:'2',requestKey:'withdraw-test-123456'}),service.request(uid,{amount:'2',requestKey:'withdraw-test-654321'})]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 let r=results.find(r=>r.status==='fulfilled').value;assert.equal((await service.status(uid)).available,'1');assert.equal(r.payment_comment,'PRUVO APP');
 await service.review({role:'admin'},{id:r.id,decision:'reject',note:'Test rejection'});assert.equal((await service.status(uid)).available,'3');
 r=await service.request(uid,{amount:'0.5',requestKey:'withdraw-next-123456'});
 service.treasury='0:'+'33'.repeat(32);
 const a=await service.review({role:'admin'},{id:r.id,decision:'approve'});assert.equal(a.transaction.messages[0].amount,'500000000');assert.equal((await service.row(uid)).min_lt,'0');
 assert.equal(a.transaction.from,service.treasury);
 assert.equal((await service.row(uid)).treasury,service.treasury);
 assert.notEqual(r.treasury,service.treasury);
 await assert.rejects(service.review({role:'admin'},{id:r.id,decision:'approve'}),{status:409});
 qualified=false;assert.equal((await service.status(uid)).available,'2.5'); // settled earnings are not retroactively rewritten
});
