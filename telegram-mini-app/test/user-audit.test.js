import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApp} from '../src/server.js';
import {clientIP,UserAudit} from '../src/user-audit.js';
import {Market} from '../src/market.js';
import {complete} from './helpers.js';
test('IP extraction trusts only the configured proxy header',()=>{
 const req={headers:{'x-forwarded-for':'1.1.1.1','x-vercel-forwarded-for':'192.0.2.7'},socket:{remoteAddress:'127.0.0.1'}};
 assert.equal(clientIP(req,true),'192.0.2.7');assert.equal(clientIP(req,false),'127.0.0.1');req.headers['x-vercel-forwarded-for']='spoof, 1.2.3.4';assert.equal(clientIP(req,true),null);
});
test('history logs outcomes without bodies, enforces admin access and expires request records',async t=>{
 let now=Date.parse('2026-11-20T10:00:00Z');const key='test-user-history-admin-key-1234567890',app=await createApp({now:()=>now,portalAdminKey:key});
 app.server.listen(0,'127.0.0.1');await once(app.server,'listening');const base='http://127.0.0.1:'+app.server.address().port;
 t.after(async()=>{app.server.closeAllConnections();await new Promise(r=>app.server.close(r));await app.store.close();});
 const req=(p,data,cookie='')=>fetch(base+p,{method:data?'POST':'GET',headers:{Origin:base,'Content-Type':'application/json',Cookie:cookie,'User-Agent':'Test Android raw-secret-not-to-save'},body:data?JSON.stringify(data):undefined});
 const u=await app.store.telegram({id:'99321',firstName:'Audit user',replayKey:'audit-u',startParam:''}),uid=await app.store.authenticate(u.token);await complete(app.store,uid);await app.store.daily(uid);
 const market=new Market(app.store,key),audit=new UserAudit(app.store,market);
 await audit.record({uid,method:'POST',path:'/api/daily',status:409,ip:'192.0.2.9',agent:'Android raw-secret-not-to-save'});
 for(const actor of [null,{role:'brand'}]){await assert.rejects(()=>audit.detail(actor,new URLSearchParams({id:uid})),{status:403});await assert.rejects(()=>audit.search(actor,new URLSearchParams()),{status:403});}
 const friend=await app.store.telegram({id:'99322',firstName:'Friend',replayKey:'audit-friend',startParam:''}),fid=await app.store.authenticate(friend.token);await app.store.db.prepare('UPDATE users SET referrer_id=? WHERE id=?').run(uid,fid);await complete(app.store,fid,{email:'friend@example.invalid'});
 const team=await audit.team({role:'admin'},new URLSearchParams({id:uid}));assert.equal(team.counts.total,1);assert.equal(team.counts.active,1);assert.equal(team.counts.qualified,1);assert.equal(team.members[0].id,fid);await assert.rejects(()=>audit.team({role:'brand'},new URLSearchParams({id:uid})),{status:403});
 const inactive=await audit.team({role:'admin'},new URLSearchParams({id:uid,filter:'inactive'}));assert.equal(inactive.members.length,0);
 const result=await audit.detail({role:'admin'},new URLSearchParams({id:uid}));assert.equal(result.ips[0].ip,'192.0.2.9');assert(result.history.some(r=>r.status===409));assert(result.history.some(r=>r.category==='Reward'));assert(!JSON.stringify(result).includes('raw-secret-not-to-save'));
 assert.equal((await audit.search({role:'admin'},new URLSearchParams('q=99321'))).users.length,1);const found=await audit.search({role:'admin'},new URLSearchParams('q=learner@example.invalid'));assert.equal(found.users.length,1);assert.equal(found.users[0].email,'learner@example.invalid');assert(found.users[0].username);assert.equal((await audit.search({role:'admin'},new URLSearchParams('q=%'))).users.length,0);
 const oldRange=await audit.detail({role:'admin'},new URLSearchParams({id:uid,from:'2026-11-19',to:'2026-11-19'}));assert.equal(oldRange.history.length,0);assert.equal(oldRange.rewards.length,0);assert.equal(oldRange.ips.length,0);assert.equal(result.from,'2026-11-20');assert.equal(result.to,'2026-11-20');
 const admin=await req('/api/portal/login',{code:key}),cookie=admin.headers.get('set-cookie').split(';')[0];assert.equal((await req('/api/portal/user-history?id='+uid,null,cookie)).status,200);assert.equal((await req('/api/portal/users')).status,401);
 const guest=await req('/api/auth/sandbox',{}),guestCookie=guest.headers.get('set-cookie').split(';')[0];await req('/api/me?secret=not-to-log',null,guestCookie);const rows=await app.store.db.prepare('SELECT * FROM user_request_history WHERE user_id<>?').all(uid);assert(!rows.some(r=>r.action==='/api/me'&&r.status===200));assert(!JSON.stringify(rows).includes('not-to-log'));assert.equal((await req('/api/portal/user-history?id='+uid,null,guestCookie)).status,401);
 const invite=await market.invite({role:'admin'},{name:'Audit brand'}),brand=await req('/api/portal/login',{code:invite.code});assert.equal((await req('/api/portal/users',null,brand.headers.get('set-cookie').split(';')[0])).status,403);
 now+=91*86400000;assert.equal((await audit.team({role:'admin'},new URLSearchParams({id:uid}))).counts.inactive,1);assert.equal((await audit.detail({role:'admin'},new URLSearchParams({id:uid}))).ips.length,0);await audit.record({uid,method:'GET',path:'/api/me',status:500,ip:null,agent:''});assert.equal((await app.store.db.prepare('SELECT COUNT(*) AS n FROM user_request_history').get()).n,1);
});
