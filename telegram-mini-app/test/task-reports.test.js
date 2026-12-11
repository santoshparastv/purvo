import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {createApp} from '../src/server.js';
import {TaskReports} from '../src/task-reports.js';
import {socialTasks,saveSocialTask} from '../src/social-tasks.js';
import {Market} from '../src/market.js';
import {CHALLENGE} from '../src/challenge.js';
const admin={role:'admin'},time=s=>Date.parse(s+'T12:00:00Z');
async function pgPool(){
 const engine=new PGlite();let tail=Promise.resolve();
 const query=async(sql,values)=>{
  if(!values&&(sql.includes('CREATE TABLE')||sql.includes('CREATE INDEX')))return engine.exec(sql);
  const r=await engine.query(sql,values);for(const f of r.fields||[])if([20,1700].includes(f.dataTypeID))for(const row of r.rows)if(row[f.name]!==null)row[f.name]=Number(row[f.name]);return {...r,rowCount:r.affectedRows};
 };
 const connect=async()=>{const prior=tail;let release;tail=new Promise(r=>release=r);await prior;return {query,release};};
 return {connect,query:async(...args)=>{const c=await connect();try{return await c.query(...args);}finally{c.release();}},end:async()=>{},destroy:()=>engine.close()};
}
for(const pg of [false,true])test(`task reports deduplicate users, preserve UTC windows and exclude test accounts (${pg?'PostgreSQL':'SQLite'})`,async t=>{
 let now=time('2026-11-01');const pool=pg?await pgPool():null;
 const app=await createApp({now:()=>now,...(pg?{database:'postgresql://fixture',databaseOptions:{pool}}:{})});const s=app.store;
 t.after(async()=>{await s.close();if(pool)await pool.destroy();});
 const user=async n=>s.authenticate((await s.telegram({id:String(99000+n),firstName:'Member '+n,replayKey:'reports-'+n,startParam:''})).token);
 const a=await user(1),b=await user(2),fake=await s.authenticate((await s.sandbox()).token);
 const first=socialTasks[0],second=socialTasks[1];
 const grant=async(uid,key,type,date,points=500)=>{now=typeof date==='number'?date:time(date);await s.grant(uid,key,type,points);};
 await grant(a,`social:${a}:${first.id}`,'social','2026-12-04');
 await grant(b,`social:${b}:${first.id}`,'social','2026-11-11');
 await grant(fake,`social:${fake}:${first.id}`,'social','2026-12-10');
 await grant(a,`social:${a}:${second.id}`,'social','2026-12-10');
 await grant(a,'spin-a-1','spin',Date.parse('2026-12-10T00:00:00Z'),25);
 await grant(a,'spin-a-2','spin','2026-12-10',25);
 await grant(b,'spin-b','spin',Date.parse('2026-12-09T23:59:59Z'),25);
 await s.db.prepare('INSERT INTO social_task_starts VALUES(?,?,?)').run(a,first.id,time('2026-12-03'));
 await s.db.prepare('INSERT INTO social_task_starts VALUES(?,?,?)').run(b,second.id,time('2026-12-10'));
 const m=new Market(s);await saveSocialTask(s,m,admin,{...first,revision:0,active:false});
 now=Date.parse('2026-12-10T23:00:00Z');const report=new TaskReports(s);
 const r=await report.report(admin,new URLSearchParams('from=2026-12-10&to=2026-12-10'));
 const social=r.tasks.find(x=>x.id==='social:'+first.id);
 assert.equal(social.active,false);assert.equal(social.dau,0);assert.equal(social.wau,1);assert.equal(social.mau,2);assert.equal(social.users,0);
 const spin=r.tasks.find(x=>x.id==='daily:spin');assert.equal(spin.users,1);assert.equal(spin.completions,2);assert.equal(spin.points,50);assert.equal(spin.wau,2);
 assert.equal(r.summary.users,1);assert.equal(r.summary.completions,3);assert.equal(r.summary.points,550);
 assert.deepEqual(r.daily.map(d=>[d.day,d.users,d.completions]),[['2026-12-10',1,3]]);
 const detail=await report.report(admin,new URLSearchParams({from:'2026-12-09',to:'2026-12-10',task:'daily:spin'}));
 assert.equal(detail.memberCount,2);assert.equal(detail.members.find(x=>x.user_id===a).actions,2);
 assert.deepEqual(detail.daily.map(x=>x.completions),[1,2]);
 const starts=await report.report(admin,new URLSearchParams({from:'2026-12-10',to:'2026-12-10',task:'social:'+second.id,participants:'started'}));
 assert.equal(starts.members[0].user_id,b);assert.equal(starts.memberCount,1);
 const empty=await report.report(admin,new URLSearchParams('from=2026-12-01&to=2026-12-02'));
 assert.deepEqual(empty.daily.map(x=>x.completions),[0,0]);
 await assert.rejects(report.report({role:'brand'}),{status:403});
 for(const q of ['to=bad','from=2026-02-30','from=2020-01-01','to=2026-12-11','task=unknown','participants=other','task=daily:spin&page=0'])await assert.rejects(report.report(admin,new URLSearchParams(q)),{status:400});
 await s.db.prepare('INSERT INTO market_brands(id,name,created_at) VALUES(?,?,?)').run('brand','Partner',now);
 for(const id of ['campaign-a','campaign-b'])await s.db.prepare('INSERT INTO market_campaigns(id,brand_id,request_key,title,lesson,url,question,options,correct,reward,budget,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,'brand',id,'Same title','Lesson','https://example.org','Question','[]',0,777,7770,'active',now);
 await s.db.prepare('INSERT INTO market_attempts(id,campaign_id,user_id,day,created_at,expires_at) VALUES(?,?,?,?,?,?)').run('try-a','campaign-a',a,'2026-12-10',now,now+1000);
 await s.db.prepare('INSERT INTO market_completions VALUES(?,?,?,?)').run('campaign-a',a,777,now);
 await grant(a,'campaign:campaign-a:'+a,'campaign',now,777);
 await s.db.prepare('INSERT INTO challenge_entries VALUES(?,?,?)').run(CHALLENGE.id,b,now);
 await s.db.prepare('INSERT INTO challenge_signups(campaign,user_id,code,status,submitted_at,reviewed_at) VALUES(?,?,?,?,?,?)').run(CHALLENGE.id,b,'code-b','verified',now-86400000,now);
 const outcomes=await report.report(admin,new URLSearchParams('from=2026-12-10&to=2026-12-10'));
 assert.equal(outcomes.tasks.find(x=>x.id==='partner:campaign-a').completions,1);
 assert.equal(outcomes.tasks.find(x=>x.id==='partner:campaign-b').completions,0);
 assert.equal(outcomes.tasks.find(x=>x.id==='partner:campaign-a').starters,1);
 assert.equal(outcomes.tasks.find(x=>x.id==='challenge:partner').dau,1);
 assert.equal(outcomes.tasks.find(x=>x.id==='challenge:join').dau,1);
 assert.equal(outcomes.summary.points,550+777);
 // Pagination counts unique people, even when they have multiple actions.
 for(let i=0;i<51;i++){
  const uid='page-member-'+i;await s.db.prepare('INSERT INTO users(id,name,kind,referral_code,created_at) VALUES(?,?,?,?,?)').run(uid,'Member '+i,'telegram',uid,now);
  await grant(uid,'daily:'+uid,'daily',now,100);
 }
 const page=await report.report(admin,new URLSearchParams('from=2026-12-10&to=2026-12-10&task=daily:checkin&page=2'));
 assert.equal(page.memberCount,51);assert.equal(page.pages,2);assert.equal(page.members.length,1);
});
