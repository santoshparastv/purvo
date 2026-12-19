import {randomInt,randomUUID} from 'node:crypto';
import {HttpError} from './auth.js';
import {listSocialTasks} from './social-tasks.js';

// An approved claim counts on its submission day, even if review takes longer.
// Historical self-claims remain in the points ledger but cannot qualify as proof.
const activity=`(
 SELECT user_id,type,created_at FROM ledger l WHERE type IN ('daily','spin','social')
 AND (type<>'social' OR NOT EXISTS(SELECT 1 FROM social_code_tasks g WHERE l.event_key='social:'||l.user_id||':'||g.task_id))
 UNION ALL SELECT user_id,'social',submitted_at FROM social_proofs WHERE status='claimed'
)`;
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
const done=(c,goal)=>c.daily>0&&c.spin>=goal&&c.social>0;
const defaults={
 title:'Christmas Challenge',notice:'',registration:true,start,end,days:7,spins:5,repeat:true,
 featured:'',bonusTitle:'Special Mystery Box',instructions:'Sign up with the partner, complete KYC there and submit your own invite code.',
 referrals:true,odds
};
const cycleLimit=s=>Math.min(s.repeat?Infinity:1,Math.floor((s.end-s.start)/day/s.days));
function validate(input,previous,tasks,limit){
 const value={};
 for(const [key,max] of Object.entries({title:46,notice:240,bonusTitle:48,instructions:400,featured:160})){
  check(typeof input[key]==='string'&&input[key].length<=max,'Check '+key+' length.');
  value[key]=input[key].trim();
 }
 check(value.title&&value.bonusTitle&&value.instructions,'Enter both titles and the partner instructions.');
 check(!value.featured||value.featured===previous.featured||tasks.some(t=>t.id===value.featured),'Select an active social task.');
 for(const key of ['registration','repeat','referrals']){
  check(typeof input[key]==='boolean','Invalid toggle.');value[key]=input[key];
 }
 for(const key of ['start','end','days','spins']){
  check(Number.isSafeInteger(input[key]),'Invalid date or daily goal.');value[key]=input[key];
 }
 const duration=(value.end-value.start)/day;
 check(value.start>0&&value.start%day===0&&value.end%day===0&&duration>=1&&duration<=366&&value.end<8640000000000000,'Choose a valid UTC date range of 1 to 366 days.');
 check(value.days>=1&&value.days<=7&&value.spins>=1&&value.spins<=5,'Use 1–7 days and 1–5 spins.');
 value.odds={};
 for(const kind of Object.keys(pools)){
  const rows=input.odds?.[kind];
  check(Array.isArray(rows)&&rows.length===pools[kind].length,'Missing prize tiers.');
  let sum=0,last=0;
  value.odds[kind]=rows.map(row=>{
   const [n,p]=Array.isArray(row)?row:[];
   const units=kind==='friend'?n:Math.round(n*1e9);
   check(Number.isFinite(n)&&n>last&&Number.isSafeInteger(units)&&units>0&&price(kind,units)===n&&n<=(kind==='friend'?100000:100),'Enter increasing positive amounts in each table.');
   last=n;
   check(Number.isFinite(p)&&p>0&&p<=100&&Math.round(p*10)/10===p,'Use positive chances in steps of 0.1%.');
   sum+=Math.round(p*10);
   if(kind!=='friend'&&limit){
    const count=limit*Math.round(p*10)/1000;
    check(Number.isInteger(count),'Chances must fit the configured reward inventory.');
   }
   return [n,p];
  });
  check(sum===1000,'Each reward table must add up to 100%.');
 }
 // Keep existing social and cycle keys tied to the same UTC dates across edits.
 value.anchor=previous.anchor??previous.start;
 return value;
}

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
   CREATE TABLE IF NOT EXISTS winter_settings(id INTEGER PRIMARY KEY,revision INTEGER NOT NULL,details TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS winter_members(uid TEXT PRIMARY KEY REFERENCES users(id),joined BIGINT NOT NULL,
    code TEXT UNIQUE, original_code TEXT, review TEXT, submitted BIGINT, reviewed BIGINT);
   CREATE TABLE IF NOT EXISTS winter_social(uid TEXT REFERENCES users(id),day_id BIGINT,task TEXT NOT NULL,confirmed BIGINT,PRIMARY KEY(uid,day_id));
   CREATE TABLE IF NOT EXISTS winter_boxes(id TEXT PRIMARY KEY,uid TEXT REFERENCES users(id),kind TEXT NOT NULL,
    source TEXT UNIQUE NOT NULL,amount BIGINT NOT NULL,created BIGINT NOT NULL,opened BIGINT);
   CREATE INDEX IF NOT EXISTS winter_owner ON winter_boxes(uid);
   CREATE TABLE IF NOT EXISTS winter_partner(id INTEGER PRIMARY KEY,url TEXT NOT NULL);`));
  if(this.live&&!this.enabled)this.configure((await this.db.prepare('SELECT setting FROM winter_config WHERE id=1').get())?.setting);
 }
 // Reconcile edited prize tables with both opened and unopened awards.
 // Count each issued box against one slot, even if its amount was removed.
 async inventory(settings){
  const rows=await this.db.prepare("SELECT uid,kind,amount,COUNT(*) AS n FROM winter_boxes WHERE kind IN ('cycle','bonus') GROUP BY uid,kind,amount").all();
  const remaining={};
  let cost=rows.reduce((sum,r)=>sum+r.n*r.amount,0);
  for(const kind of ['cycle','bonus']){
   const slots=kind==='cycle'?cycleLimit(settings):1;
   const pool=settings.odds[kind].map(([n,p])=>[Math.round(n*1e9),slots*this.limit*Math.round(p*10)/1000]);
   const issued=new Map();
   for(const r of rows){
    if(r.kind!==kind)continue;
    issued.set(r.uid,(issued.get(r.uid)||0)+r.n);
    const tier=pool.find(([amount])=>amount===r.amount);
    if(tier)tier[1]-=Math.min(tier[1],r.n);
   }
   // If repeat cycles were reduced, past extra wins cannot consume other users' slots.
   const needed=slots*this.limit-[...issued.values()].reduce((n,count)=>n+Math.min(count,slots),0);
   let surplus=pool.reduce((n,[,count])=>n+count,0)-needed;
   for(const tier of pool){
    const remove=Math.min(tier[1],surplus);
    tier[1]-=remove;
    surplus-=remove;
    cost+=tier[0]*tier[1];
   }
   remaining[kind]=pool;
  }
  check(cost<=this.budget,'These settings exceed the available TON budget.');
  return remaining;
 }
 async award(uid,kind,source,settings){
  if(await this.db.prepare('SELECT id FROM winter_boxes WHERE source=?').get(source))return;
  const pool=this.live&&kind!=='friend'?(await this.inventory(settings))[kind]:
   settings.odds[kind].map(([n,p])=>[kind==='friend'?n:Math.round(n*1e9),Math.round(p*10)]);
  check(pool.some(([,count])=>count>0),'Reward unavailable.');
  const amount=draw(pool);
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
 async settings(){
  const row=await this.db.prepare('SELECT revision,details FROM winter_settings WHERE id=1').get();
  return row?{revision:row.revision,settings:JSON.parse(row.details)}:{revision:0,settings:defaults};
 }
 async admin(actor,data){
  if(actor?.role!=='admin')throw new HttpError(403,'Admin access required.');
  return this.s.tx(async()=>{
   const tasks=await listSocialTasks(this.s);
   const {revision,settings}=await this.settings();
   const joined=(await this.db.prepare('SELECT COUNT(*) AS n FROM winter_members').get()).n;
   if(data){
    if(data.url!==undefined||data.settings){
     const url=String(data.url??'').trim();
     check(!url||(/^https:\/\//i.test(url)&&url.length<=2000&&URL.canParse(url)&&!new URL(url).username&&!new URL(url).password),'Enter an HTTPS signup URL.');
     if(data.settings)check(data.revision===revision,'Settings changed. Refresh before saving.');
     const next=data.settings?validate(data.settings,settings,tasks,this.limit):settings;
     if(data.settings&&this.live)await this.inventory(next);
     await this.db.prepare('INSERT INTO winter_settings VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,details=excluded.details').run(revision+1,JSON.stringify(next));
     await this.db.prepare('INSERT INTO winter_partner VALUES(1,?) ON CONFLICT(id) DO UPDATE SET url=excluded.url').run(url);
    }else{
     check(this.enabled&&['approved','rejected'].includes(data.review),'Review unavailable.');
     const result=await this.db.prepare("UPDATE winter_members SET review=?,reviewed=? WHERE uid=? AND review='pending' AND submitted=?").run(data.review,this.s.now(),String(data.uid),Number(data.submitted));
     check(result.changes===1,'Review already updated.');
     if(data.review==='approved')await this.award(data.uid,'bonus','bonus:'+data.uid,settings);
    }
   }
   const reviews=await this.db.prepare(`SELECT m.uid,a.username,m.original_code,m.submitted,m.review,m.reviewed FROM winter_members m JOIN accounts a ON a.user_id=m.uid WHERE m.review IS NOT NULL ORDER BY m.submitted DESC`).all();
   return {...await this.settings(),joined,tasks:tasks.map(({id,title})=>({id,title})),url:await this.url(),
    rows:reviews.filter(r=>r.review==='pending'),history:reviews.filter(r=>r.review!=='pending'),
    boxes:await this.db.prepare('SELECT kind,COUNT(*) AS issued,COUNT(opened) AS opened FROM winter_boxes GROUP BY kind').all()};
  });
 }

 async url(){return (await this.db.prepare('SELECT url FROM winter_partner WHERE id=1').get())?.url||'';}
 async referrals(uid,joined,settings){
  const {start,end}=settings;
  const rows=await this.db.prepare(`SELECT u.id,l.type FROM users u JOIN accounts a ON a.user_id=u.id
   JOIN ${activity} l ON l.user_id=u.id WHERE u.referrer_id=? AND u.created_at>=? AND u.created_at<?
   AND a.completed_at<? AND l.created_at>=? AND l.created_at<? AND l.type IN ('daily','spin','social')
   AND NOT EXISTS(SELECT 1 FROM winter_boxes b WHERE b.source='friend:'||u.id)`).all(uid,Math.max(joined,start),end,end,start,end);
  for(const [id,events] of Object.entries(Object.groupBy(rows,r=>r.id))){
   if(done(counts(events),settings.spins))await this.award(uid,'friend','friend:'+id,settings);
  }
 }
 // Reminder previews must never allocate prizes or change a user's balance.
 async progressData(settings,uid){
   const target=uid==null?'IN (SELECT uid FROM winter_members)':'= ?';
   const args=uid==null?[]:[uid];
   const [boxes,events,visits]=await Promise.all([
    this.db.prepare(`SELECT uid,source FROM winter_boxes WHERE kind='cycle' AND uid ${target}`).all(...args),
    this.db.prepare(`SELECT user_id,type,created_at FROM ${activity} events WHERE user_id ${target} AND created_at>=? AND created_at<?`).all(...args,settings.start,settings.end),
    this.db.prepare(`SELECT * FROM winter_social WHERE uid ${target} AND task NOT IN (SELECT task_id FROM social_code_tasks)`).all(...args)
   ]);
   const awards=Object.groupBy(boxes,b=>b.uid),activityByUser=Object.groupBy(events,e=>e.user_id),social=Object.groupBy(visits,v=>v.uid);
   return id=>({awarded:awards[id]||[],events:activityByUser[id]||[],visits:social[id]||[]});
 }
 async progress(uid,joined,settings,now,snapshot){
   const {start,end,days}=settings,duration=(end-start)/day;
   const today=Math.floor((now-start)/day),offset=(start-(settings.anchor??start))/day;
   const earned=[];
   const {awarded,events,visits}=(snapshot??await this.progressData(settings,uid))(uid);
   let first=Math.max(0,Math.floor((joined-start)/day));
   for(const box of awarded)first=Math.max(first,Number(box.source.split(':').at(-1))-offset+1);
   const confirmations=visits.filter(v=>v.confirmed).map(v=>({type:'social',created_at:v.confirmed}));
   const byDay=Object.groupBy([...events,...confirmations],e=>Math.floor((e.created_at-start)/day));
   let cycles=awarded.length,streak=cycles&&!settings.repeat?days:0;
   for(let d=first,max=cycleLimit(settings);cycles<max&&d<=Math.min(today,duration-1);d++){
    if(done(counts(byDay[d]||[]),settings.spins)){
     if(++streak===days){
      earned.push('cycle:'+uid+':'+(d+offset));
      cycles++;if(!settings.repeat)break;streak=0;
     }
    }else if(d<today)streak=0;
   }
   return {earned,cycles,streak,counts:counts(byDay[today]||[]),visits,maxCycles:cycleLimit(settings)};
 }
 async run(uid,action='',data={}){
  await this.s.requireOnboarding(uid);
  return this.s.tx(async()=>{
   const {settings}=await this.settings();
   const {start,end,days,registration}=settings,duration=(end-start)/day;
   const offset=(start-(settings.anchor??start))/day;
   const now=this.s.now(),today=Math.floor((now-start)/day),active=this.enabled&&now>=start&&now<end;
   const {anchor,...publicSettings}=settings;
   const state={...publicSettings,active,phase:now>=end?'closed':active?'active':'upcoming',preview:!this.live,
    daysLeft:Math.max(0,Math.min(duration,duration-today)),boxes:[],odds:this.enabled?settings.odds:null};
   check(!action||active||(this.enabled&&action==='open'),'Challenge unavailable.');
   if(!this.enabled)return state;
   const member=()=>this.db.prepare('SELECT * FROM winter_members WHERE uid=?').get(uid);
   let m=await member();
   if(action==='join'&&!m){
    check(registration,'Registration is paused.');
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
   let task=tasks.find(t=>t.id===settings.featured)||tasks[today%tasks.length];
   if(task?.inviteRequired&&await this.db.prepare("SELECT 1 FROM social_proofs WHERE user_id=? AND task_id=? AND status='claimed'").get(uid,task.id)){
    task=tasks.find(t=>!t.inviteRequired);
   }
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
    check(task&&!task.inviteRequired&&task.id===data.task,'Refresh today’s social task.');
    if(action==='visit')await this.db.prepare('INSERT INTO winter_social(uid,day_id,task) VALUES(?,?,?) ON CONFLICT(uid,day_id) DO UPDATE SET task=excluded.task').run(uid,today+offset,task.id);
    else check((await this.db.prepare('UPDATE winter_social SET confirmed=? WHERE uid=? AND day_id=? AND task=?').run(now,uid,today+offset,task.id)).changes,'Open today’s task first.');
   }
   const {earned,cycles,streak,counts:todayCounts,visits}=await this.progress(uid,m.joined,settings,now);
   for(const source of earned)await this.award(uid,'cycle',source,settings);
   if(settings.referrals)await this.referrals(uid,m.joined,settings);
   state.boxes=(await this.db.prepare('SELECT * FROM winter_boxes WHERE uid=? ORDER BY created DESC').all(uid)).map(b=>({id:b.id,kind:b.kind,amount:b.opened?price(b.kind,b.amount):null}));
   return {...state,streak,cycles,counts:todayCounts,task,visited:visits.some(v=>v.day_id===today+offset&&v.task===task?.id)};
  });
 }
}
