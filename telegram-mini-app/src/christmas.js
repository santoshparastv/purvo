import {randomInt,randomUUID} from 'node:crypto';
import {HttpError} from './auth.js';
import {listSocialTasks} from './social-tasks.js';

export const start=Date.UTC(2026,11,19), end=Date.UTC(2027,0,1);
const day=86400000;
const pools={
 cycle:[[50_000_000,90],[100_000_000,9.9],[5_000_000_000,0.1]],
 bonus:[[10_000_000,90],[100_000_000,9.9],[10_000_000_000,0.1]],
 friend:[[50,35],[100,30],[250,20],[500,10],[1000,5]]
};
const price=(kind,n)=>kind==='friend'?n:n/1e9;
const odds=Object.fromEntries(Object.entries(pools).map(([k,p])=>[k,p.map(([n,w])=>[price(k,n),w])]));
function check(ok,msg){if(!ok)throw new HttpError(409,msg);}
function draw(pool){
 let r=randomInt(pool.reduce((s,[,w])=>s+w,0));
 for(const [n,w] of pool)if((r-=w)<0)return n;
}
function counts(events){
 const result={daily:0,spin:0,social:0};
 for(const e of events)result[e.type]++;
 return result;
}
const done=c=>c.daily>0&&c.spin>=5&&c.social>0;
export class Christmas{
 constructor(store,{live=false,config,preview=false}={}){
  this.s=store;this.db=store.db;this.live=live;
  this.enabled=preview&&!live;
  if(config)this.configure(config);
 }
 configure(config){
  const [limit,budget]=String(config||'').split(',').map(Number);
  this.limit=limit;
  this.budget=budget*1e9;
  if(this.live&&Number.isSafeInteger(limit)&&limit>0&&Number.isSafeInteger(this.budget)){
   let total=0;
   for(const kind of ['cycle','bonus'])for(const [amount,p] of pools[kind]){
    const count=limit*p/100;
    if(!Number.isInteger(count))return;
    total+=count*amount;
   }
   this.enabled=total<=this.budget;
  }
 }
 async initialize(){
  await this.s.tx(()=>this.db.exec(`
   CREATE TABLE IF NOT EXISTS winter_config(id INTEGER PRIMARY KEY,setting TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS winter_members(uid TEXT PRIMARY KEY REFERENCES users(id),joined BIGINT NOT NULL,
    code TEXT UNIQUE, original_code TEXT, review TEXT, submitted BIGINT, reviewed BIGINT);
   CREATE TABLE IF NOT EXISTS winter_social(uid TEXT REFERENCES users(id),day_id BIGINT,task TEXT NOT NULL,confirmed BIGINT,PRIMARY KEY(uid,day_id));
   CREATE TABLE IF NOT EXISTS winter_boxes(id TEXT PRIMARY KEY,uid TEXT REFERENCES users(id),kind TEXT NOT NULL,
    source TEXT UNIQUE NOT NULL,amount BIGINT NOT NULL,created BIGINT NOT NULL,opened BIGINT);
   CREATE INDEX IF NOT EXISTS winter_owner ON winter_boxes(uid);
   CREATE TABLE IF NOT EXISTS winter_partner(id INTEGER PRIMARY KEY,url TEXT NOT NULL);`));
  if(this.live&&!this.enabled)this.configure((await this.db.prepare('SELECT setting FROM winter_config WHERE id=1').get())?.setting);
 }
 // Store transactions serialize both the member limit and inventory draws.
 async award(uid,kind,source){
  if(await this.db.prepare('SELECT id FROM winter_boxes WHERE source=?').get(source))return;
  const pool=pools[kind].map(([n,p])=>[n,kind==='friend'?p:this.live?this.limit*p/100:Math.round(p*100)]);
  let reserved=0;
  if(this.live&&kind!=='friend'){
   const rows=await this.db.prepare("SELECT kind,amount,COUNT(*) AS n FROM winter_boxes WHERE kind<>'friend' GROUP BY kind,amount").all();
   for(const r of rows){
    reserved+=r.amount*r.n;
    if(r.kind===kind)pool.find(([n])=>n===r.amount)[1]-=r.n;
   }
  }
  const amount=draw(pool);
  check(!this.live||kind==='friend'||reserved+amount<=this.budget,'Reward unavailable.');
  await this.db.prepare('INSERT INTO winter_boxes(id,uid,kind,source,amount,created) VALUES(?,?,?,?,?,?)').run(randomUUID(),uid,kind,source,amount,this.s.now());
 }
 async open(uid,id){
  const b=await this.db.prepare('SELECT * FROM winter_boxes WHERE uid=? AND id=?').get(uid,String(id));
  check(b,'Box unavailable.');
  if(b.opened!=null)return;
  const key='winter:'+b.id;
  if(b.kind==='friend')await this.s.grant(uid,key,'christmas',b.amount);
  else if(this.live){
   check((await this.db.prepare('SELECT kind FROM users WHERE id=?').get(uid)).kind==='telegram','Telegram session required.');
   await this.db.prepare('INSERT INTO ton_earnings(event_key,user_id,network,amount,source,created_at) VALUES(?,?,?,?,?,?)').run(key,uid,'-239',String(b.amount),'christmas:'+b.kind,this.s.now());
  }
  await this.db.prepare('UPDATE winter_boxes SET opened=? WHERE id=?').run(this.s.now(),b.id);
 }
 async admin(actor,data){
  if(actor?.role!=='admin')throw new HttpError(403,'Admin access required.');
  return this.s.tx(async()=>{
   if(data){
    if(data.url!==undefined){
     const url=String(data.url).trim();
     check(!url||(URL.canParse(url)&&new URL(url).protocol==='https:'&&!new URL(url).username&&!new URL(url).password),'Enter an HTTPS signup URL.');
     await this.db.prepare('INSERT INTO winter_partner VALUES(1,?) ON CONFLICT(id) DO UPDATE SET url=excluded.url').run(url);
    }else{
     check(this.enabled&&['approved','rejected'].includes(data.review),'Review unavailable.');
     const result=await this.db.prepare("UPDATE winter_members SET review=?,reviewed=? WHERE uid=? AND review='pending' AND submitted=?").run(data.review,this.s.now(),String(data.uid),Number(data.submitted));
     check(result.changes===1,'Review already updated.');
     if(data.review==='approved')await this.award(data.uid,'bonus','bonus:'+data.uid);
    }
   }
   return {url:await this.url(),rows:await this.db.prepare(`SELECT m.uid,a.username,m.original_code,m.submitted FROM winter_members m JOIN accounts a ON a.user_id=m.uid WHERE m.review='pending' ORDER BY m.submitted`).all()};
  });
 }
 async url(){return (await this.db.prepare('SELECT url FROM winter_partner WHERE id=1').get())?.url||'';}
 async referrals(uid,joined){
  const rows=await this.db.prepare(`SELECT u.id,l.type FROM users u JOIN accounts a ON a.user_id=u.id
   JOIN ledger l ON l.user_id=u.id WHERE u.referrer_id=? AND u.created_at>=? AND u.created_at<?
   AND a.completed_at<? AND l.created_at<? AND l.type IN ('daily','spin','social')
   AND NOT EXISTS(SELECT 1 FROM winter_boxes b WHERE b.source='friend:'||u.id)`).all(uid,joined,end,end,end);
  for(const [id,events] of Object.entries(Object.groupBy(rows,r=>r.id))){
   if(done(counts(events)))await this.award(uid,'friend','friend:'+id);
  }
 }
 async run(uid,action='',data={}){
  await this.s.requireOnboarding(uid);
  return this.s.tx(async()=>{
   const now=this.s.now(),today=Math.floor((now-start)/day),active=this.enabled&&now>=start&&now<end;
   const state={start,end,active,phase:now>=end?'closed':active?'active':'upcoming',preview:!this.live,
    daysLeft:Math.max(0,Math.min(13,13-today)),boxes:[],odds:this.enabled?odds:null};
   check(!action||active||(this.enabled&&action==='open'),'Challenge unavailable.');
   if(!this.enabled)return state;
   const member=()=>this.db.prepare('SELECT * FROM winter_members WHERE uid=?').get(uid);
   let m=await member();
   if(action==='join'&&!m){
    check(!this.live||(await this.db.prepare('SELECT COUNT(*) AS n FROM winter_members').get()).n<this.limit,'Registration closed.');
    await this.db.prepare('INSERT INTO winter_members(uid,joined) VALUES(?,?)').run(uid,now);
    m=await member();
   }
   check(!action||m,'Join the challenge first.');
   if(!m)return state;
   state.joined=true;
   state.url=await this.url();
   state.partner=Boolean(state.url);
   const tasks=await listSocialTasks(this.s);
   const task=tasks[today%tasks.length];
   if(action==='submit'){
    const code=String(data.code||'').trim();
    check(state.partner&&(!m.review||m.review==='rejected')&&/^[a-z0-9_-]{3,64}$/i.test(code),'Check your invite code and submission status.');
    check(!await this.db.prepare('SELECT uid FROM winter_members WHERE code=? AND uid<>?').get(code.toLowerCase(),uid),'This code is unavailable.');
    await this.db.prepare("UPDATE winter_members SET code=?,original_code=?,review='pending',submitted=?,reviewed=NULL WHERE uid=?").run(code.toLowerCase(),code,now,uid);
    m=await member();
   }
   state.review=m.review;
   if(action==='open')await this.open(uid,data.id);
   if(action==='visit'||action==='confirm'){
    check(task&&task.id===data.task,'Refresh today’s social task.');
    if(action==='visit')await this.db.prepare('INSERT INTO winter_social(uid,day_id,task) VALUES(?,?,?) ON CONFLICT(uid,day_id) DO UPDATE SET task=excluded.task').run(uid,today,task.id);
    else check((await this.db.prepare('UPDATE winter_social SET confirmed=? WHERE uid=? AND day_id=? AND task=?').run(now,uid,today,task.id)).changes,'Open today’s task first.');
   }
   const first=Math.floor((m.joined-start)/day);
   const events=await this.db.prepare("SELECT type,created_at FROM ledger WHERE user_id=? AND created_at>=? AND created_at<? AND type IN ('daily','spin','social')").all(uid,start+first*day,end);
   const visits=await this.db.prepare('SELECT * FROM winter_social WHERE uid=?').all(uid);
   for(const v of visits)if(v.confirmed)events.push({type:'social',created_at:v.confirmed});
   const byDay=Object.groupBy(events,e=>Math.floor((e.created_at-start)/day));
   let streak=0,cycles=0;
   for(let d=first;d<=Math.min(today,12);d++){
    if(done(counts(byDay[d]||[]))){
     if(++streak===7){
      await this.award(uid,'cycle','cycle:'+uid+':'+d);
      cycles++;streak=0;
     }
    }else if(d<today)streak=0;
   }
   await this.referrals(uid,m.joined);
   state.boxes=(await this.db.prepare('SELECT * FROM winter_boxes WHERE uid=? ORDER BY created DESC').all(uid)).map(b=>({id:b.id,kind:b.kind,amount:b.opened?price(b.kind,b.amount):null}));
   return {...state,streak,cycles,counts:counts(byDay[today]||[]),task,visited:visits.some(v=>v.day_id===today&&v.task===task?.id)};
  });
 }
}
