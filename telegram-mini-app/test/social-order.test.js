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

import {socialReviews} from '../src/social-tasks.js';
import {Christmas,start} from '../src/christmas.js';
for(const postgres of [false,true])test('invite proof gates both claim routes, admin review and legacy signups '+(postgres?'PG':'SQLite'),async t=>{
 const pool=postgres?await embeddedPool():null;
 let now=start;
 const store=await Store.open(postgres?'postgresql://fixture':':memory:',()=>now,pool?{pool}:{});
 t.after(async()=>{await store.close();await pool?.destroy();});
 const market=new Market(store),admin={role:'admin'},c=new Christmas(store,{preview:true});await c.initialize();
 const uid=await store.authenticate((await store.sandbox()).token),other=await store.authenticate((await store.sandbox()).token);
 await complete(store,uid);await complete(store,other);
 const taskId='signup';
 await store.db.prepare("INSERT INTO social_task_catalog VALUES(?,?,?,?,?,?,?,?)").run(taskId,'Signup','Join','https://zulti.com/start','↗',2000,1,1);
 await store.grant(other,'social:'+other+':'+taskId,'social',2000);
 await store.db.prepare("INSERT INTO winter_social VALUES(?,?,?,?)").run(other,0,taskId,now);
 await installSocialTasks(store);
 const {settings,revision}=await c.admin(admin);
 await c.admin(admin,{settings:{...settings,featured:taskId},revision,url:''});
 for(const id of [uid,other]){
  const state=await c.run(id,'join');assert(state.task.inviteRequired);assert.equal(state.counts.social,0);
  await socialAction(store,id,{taskId});
  await assert.rejects(socialAction(store,id,{taskId,confirmed:true},true),/approval/);
  for(const action of ['confirm','visit'])await assert.rejects(c.run(id,action,{task:taskId}),/Refresh/);
 }
 const submit=(user,code)=>socialAction(store,user,{taskId,code},'submit');
 const claim=user=>socialAction(store,user,{taskId,confirmed:true},true);
 await assert.rejects(submit(uid,''),/valid/);
 const result=await submit(uid,'Test-123');
 assert.equal(result.profile.socialReviews.signup.status,'pending');
 assert(!JSON.stringify(result.profile).includes('Test-123'));
 await assert.rejects(submit(other,'test-123'),/already/);
 await assert.rejects(claim(uid),/approval/);
 const first=(await socialReviews(store,market,admin))[0];
 await assert.rejects(socialReviews(store,market,{role:'brand'},{id:first.id,status:'approved'}),/Admin/);
 await socialReviews(store,market,admin,{id:first.id,status:'rejected'});
 await assert.rejects(claim(uid),/approval/);
 await submit(uid,'Fixed');
 await assert.rejects(socialReviews(store,market,admin,{id:first.id,status:'approved'}),/changed/);
 await submit(other,'Another');
 for(const r of await socialReviews(store,market,admin))await socialReviews(store,market,admin,{id:r.id,status:'approved'});
 assert.equal((await c.run(uid)).counts.social,0);
 const awards=await Promise.all([claim(uid),claim(uid)]);
 assert.equal(awards.reduce((sum,x)=>sum+x.awarded,0),2000);
 assert.equal((await claim(other)).awarded,0);
 for(const id of [uid,other]){
  assert.equal((await c.run(id)).counts.social,1);
  assert((await store.profile(id)).completedSocialTaskIds.includes(taskId));
 }
 now+=86400000;
 assert.equal((await c.run(uid)).counts.social,0);
 assert.notEqual((await c.run(uid)).task.id,taskId);
});
