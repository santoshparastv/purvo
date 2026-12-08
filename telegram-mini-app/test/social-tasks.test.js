import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../src/store.js';
import {socialTasks,socialAction} from '../src/social-tasks.js';
import {complete} from './helpers.js';

test('social rewards require onboarding, a valid started task and confirmation; retries award once',async t=>{
 const s=await Store.open(':memory:');t.after(()=>s.close());
 const uid=await s.authenticate((await s.sandbox()).token),other=await s.authenticate((await s.sandbox()).token);
 const taskId=socialTasks[0].id;
 await assert.rejects(()=>socialAction(s,uid,{taskId}),/profile/i);
 await complete(s,uid);await complete(s,other);
 await assert.rejects(()=>socialAction(s,uid,{taskId:'fake'}),/available/);
 await assert.rejects(()=>socialAction(s,uid,{taskId,confirmed:true},true),/Open/);
 await socialAction(s,uid,{taskId});
 await assert.rejects(()=>socialAction(s,uid,{taskId},true),/Confirm/);
 await assert.rejects(()=>socialAction(s,other,{taskId,confirmed:true},true),/Open/);
 const before=(await s.profile(uid)).points;
 const results=await Promise.all(Array.from({length:5},()=>socialAction(s,uid,{taskId,confirmed:true,reward:999999},true)));
 assert.equal(results.reduce((n,r)=>n+r.awarded,0),500);
 let p=await s.profile(uid);assert.equal(p.points,before+500);assert.deepEqual(p.completedSocialTaskIds,[taskId]);
 assert.equal((await s.leaderboard(uid,'all','points')).you.points,3000);
 for(const task of socialTasks.slice(1)){await socialAction(s,uid,{taskId:task.id});await socialAction(s,uid,{taskId:task.id,confirmed:true},true);}
 p=await s.profile(uid);assert.equal(p.points,before+2500);assert.equal(p.completedSocialTaskIds.length,5);
 assert.equal((await s.profile(other)).completedSocialTaskIds.length,0);
});

test('admin catalog edits persist, publish and pause cards without duplicating claims',async t=>{
 const {listSocialTasks,saveSocialTask}=await import('../src/social-tasks.js');
 const {Market}=await import('../src/market.js');
 const s=await Store.open(':memory:');t.after(()=>s.close());const m=new Market(s),admin={role:'admin'};
 const task=(await listSocialTasks(s))[0],edit={...task,active:true,url:'https://example.com/new'};
 await assert.rejects(()=>saveSocialTask(s,m,{role:'brand'},edit),/Admin/);
 await assert.rejects(()=>saveSocialTask(s,m,admin,{...edit,url:'javascript:alert(1)'}),/HTTPS/);
 const uid=await s.authenticate((await s.sandbox()).token);await complete(s,uid);
 await socialAction(s,uid,{taskId:task.id});await socialAction(s,uid,{taskId:task.id,confirmed:true},true);
 await saveSocialTask(s,m,admin,edit);
 assert.equal((await listSocialTasks(s))[0].url,edit.url);
 assert.equal((await socialAction(s,uid,{taskId:task.id,confirmed:true},true)).awarded,0);
 await assert.rejects(()=>saveSocialTask(s,m,admin,edit),/changed/);
 const created=await saveSocialTask(s,m,admin,{title:'New task',description:'Join our community',url:'https://t.me/PruvoOfficial',icon:'↗',reward:700,active:true});
 assert.equal((await listSocialTasks(s)).length,6);
 await socialAction(s,uid,{taskId:created.id});
 assert.equal((await socialAction(s,uid,{taskId:created.id,confirmed:true},true)).awarded,700);
 const latest=(await listSocialTasks(s,true)).find(x=>x.id===created.id);
 await saveSocialTask(s,m,admin,{...latest,active:false});
 assert.equal((await listSocialTasks(s)).length,5);
 await assert.rejects(()=>socialAction(s,uid,{taskId:created.id}),/available/);
 await saveSocialTask(s,m,admin,{...latest,revision:2,active:true});
 assert.equal((await socialAction(s,uid,{taskId:created.id,confirmed:true},true)).awarded,0);
});
