import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {Store} from '../src/store.js';
import {Market} from '../src/market.js';
import {listSocialTasks,saveSocialTask,socialAction,installSocialTasks} from '../src/social-tasks.js';
import {complete} from './helpers.js';

async function embeddedPool(){
 const engine=new PGlite();let tail=Promise.resolve();
 const query=async(sql,values)=>{
  if(!values&&sql.includes('CREATE TABLE'))return engine.exec(sql);
  const result=await engine.query(sql,values);
  for(const f of result.fields||[])if([20,1700].includes(f.dataTypeID))for(const r of result.rows)if(r[f.name]!==null)r[f.name]=Number(r[f.name]);
  return {...result,rowCount:result.affectedRows};
 };
 const connect=async()=>{const prior=tail;let release;tail=new Promise(r=>release=r);await prior;return {query,release};};
 return {connect,query:async(...args)=>{const c=await connect();try{return await c.query(...args);}finally{c.release();}},end:async()=>{},destroy:()=>engine.close()};
}
for(const postgres of [false,true])test(`social task order persists, shifts positions and preserves claims (${postgres?'PostgreSQL':'SQLite'})`,async t=>{
 const pool=postgres?await embeddedPool():null;
 const store=await Store.open(postgres?'postgresql://fixture':':memory:',Date.now,pool?{pool}:{});
 t.after(async()=>{await store.close();if(pool)await pool.destroy();});
 const market=new Market(store),admin={role:'admin'},initial=await listSocialTasks(store,true);
 const uid=await store.authenticate((await store.sandbox()).token);await complete(store,uid);
 const last=initial.at(-1);await socialAction(store,uid,{taskId:last.id});await socialAction(store,uid,{taskId:last.id,confirmed:true},true);
 await saveSocialTask(store,market,admin,{...last,active:true,position:1});
 let tasks=await listSocialTasks(store,true);
 assert.deepEqual(tasks.map(t=>t.id),[last.id,...initial.slice(0,-1).map(t=>t.id)]);
 assert.deepEqual(tasks.map(t=>t.position),[1,2,3,4,5]);
 assert.equal((await socialAction(store,uid,{taskId:last.id,confirmed:true},true)).awarded,0);
 await assert.rejects(saveSocialTask(store,market,admin,{...initial[0],active:true,position:1}),/changed/);
 for(const position of [0,-1,1.5,6,'1'])await assert.rejects(saveSocialTask(store,market,admin,{...tasks[0],active:true,position}),/Display order/);
 await assert.rejects(saveSocialTask(store,market,{role:'brand'},{...tasks[0],active:true,position:2}),/Admin/);
 await saveSocialTask(store,market,admin,{...tasks[0],active:false});
 assert.deepEqual((await listSocialTasks(store)).map(t=>t.id),initial.slice(0,-1).map(t=>t.id));
 const created=await saveSocialTask(store,market,admin,{title:'First new task',description:'Visit the community page',url:'https://example.com/',icon:'↗',reward:500,active:true,position:1});
 assert.equal((await listSocialTasks(store))[0].id,created.id);
 await installSocialTasks(store);
 tasks=await listSocialTasks(store,true);assert.equal(tasks[0].id,created.id);assert.equal(tasks[1].id,last.id);
 await saveSocialTask(store,market,admin,{...tasks[1],active:true,position:tasks.length});
 assert.equal((await listSocialTasks(store)).at(-1).id,last.id);
 assert.equal((await socialAction(store,uid,{taskId:last.id,confirmed:true},true)).awarded,0);
});
