import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../src/server.js';
import {operationsReport} from '../src/operations.js';
import {Challenge,CHALLENGE} from '../src/challenge.js';
import {complete} from './helpers.js';
import {setSubscription,markDeliveryUnavailable} from '../src/notifications.js';
import {UserAudit} from '../src/user-audit.js';
import {PGlite} from '@electric-sql/pglite';
async function poolFixture(){
  const engine=new PGlite();let tail=Promise.resolve();
  const query=async(sql,values)=>{
    if(!values&&(sql.includes('CREATE TABLE')||sql.includes('CREATE INDEX')))return engine.exec(sql);
    const result=await engine.query(sql,values);
    for(const field of result.fields||[])if([20,1700].includes(field.dataTypeID))for(const row of result.rows)if(row[field.name]!==null)row[field.name]=Number(row[field.name]);
    return {...result,rowCount:result.affectedRows};
  };
  const connect=async()=>{const prior=tail;let release;tail=new Promise(r=>release=r);await prior;return {query,release};};
  return {connect,query:async(...args)=>{const c=await connect();try{return await c.query(...args);}finally{c.release();}},end:async()=>{},destroy:()=>engine.close()};
}
for(const pg of [false,true])test(`operations snapshots separate opt-out, blocked delivery and challenge enrollment (${pg?'PostgreSQL':'SQLite'})`,async t=>{
 const pool=pg?await poolFixture():null,now=CHALLENGE.start+86400000;
 const app=await createApp({now:()=>now,...(pool?{database:'postgresql://fixture',databaseOptions:{pool}}:{})});
 t.after(async()=>{await app.store.close();if(pool)await pool.destroy();});const s=app.store;
 const auth=await s.telegram({id:'998001',firstName:'Real member',replayKey:'operations',startParam:''});const id=await s.authenticate(auth.token);await complete(s,id);await s.daily(id);await s.spin(id);
 const c=new Challenge(s);await c.configure({role:'admin'},{title:'Partner',url:'https://example.org'});await c.join(id);
 await setSubscription(s,'998001',true);await markDeliveryUnavailable(s,'998001','chat not found');
 const sandbox=await s.sandbox();const sid=await s.authenticate(sandbox.token);await complete(s,sid);
 const audit=new UserAudit(s,{audit:async()=>{}});await audit.record({uid:id,method:'GET',path:'/api/me',status:500,ip:null,agent:'test'});await audit.record({uid:sid,method:'GET',path:'/api/me',status:500,ip:null,agent:'test'});
 const r=await operationsReport(s,{role:'admin'});assert.equal(r.challenge.joined,1);assert.equal(r.challenge.remaining,9999);assert.equal(r.notifications.enabled,1);assert.equal(r.notifications.optedOut,0);assert.equal(r.notifications.blocked,1);assert.equal(Number(r.errors[0].count),1);assert.equal(r.latest.length,1);assert.equal(r.latest[0].id,id);assert.equal(r.challenge.payoutReady,false);assert.equal(r.spinRewards[0].points,250);
 await s.db.prepare('UPDATE accounts SET username=?,full_name=? WHERE user_id=?').run('user_0786a0d29ad9d507','Priya Sharma',id);
 assert.equal((await operationsReport(s,{role:'admin'})).latest[0].displayName,'Priya Sharma');
 assert.equal((await audit.search({role:'admin'},new URLSearchParams({q:'Priya Sharma'}))).users[0].displayName,'Priya Sharma');
 assert.equal((await audit.detail({role:'admin'},new URLSearchParams({id}))).user.displayName,'Priya Sharma');
 await s.db.prepare('UPDATE accounts SET full_name=? WHERE user_id=?').run('',id);
 assert.equal((await operationsReport(s,{role:'admin'})).latest[0].displayName,'Real member');
 await setSubscription(s,'998001',false);assert.equal((await operationsReport(s,{role:'admin'})).notifications.optedOut,1);
 await assert.rejects(operationsReport(s,{role:'brand'}),{status:403});
});
