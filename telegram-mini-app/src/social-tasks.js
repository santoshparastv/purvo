import {randomUUID} from 'node:crypto';
import {HttpError} from './auth.js';

const post='https://x.com/pruvo_app/status/2123779574089826724';
export const socialTasks=[
  {id:'x-post-2123779574089826724-repost',title:'Like & Repost on X',description:'Like and repost our PRUVO post.',url:post,icon:'𝕏',reward:500},
  {id:'x-post-2123779574089826724-share',title:'Share this post',description:'Share our PRUVO post on X.',url:'https://x.com/intent/post?url='+encodeURIComponent(post),icon:'↗',reward:500},
  {id:'x-follow-pruvo',title:'Follow PRUVO on X',description:'Follow @pruvo_app for news and updates.',url:'https://x.com/pruvo_app',icon:'𝕏',reward:500},
  {id:'telegram-join-pruvo',title:'Join our Telegram channel',description:'Join @PruvoOfficial and stay in the loop.',url:'https://t.me/PruvoOfficial',icon:'↗',reward:500},
  {id:'visit-pruvo-website',title:'Visit Website',description:'Explore the official PRUVO website.',url:'https://www.pruvoapp.xyz/',icon:'↗',reward:500}
];
export const socialCatalogSchema=`CREATE TABLE IF NOT EXISTS social_task_catalog (
 id TEXT PRIMARY KEY,title TEXT NOT NULL,description TEXT NOT NULL,url TEXT NOT NULL,
 icon TEXT NOT NULL,reward INTEGER NOT NULL,active INTEGER NOT NULL,revision INTEGER NOT NULL)`;
export async function listSocialTasks(store,all=false){
 const rows=await store.db.prepare('SELECT * FROM social_task_catalog ORDER BY id').all();
 const ordering=await store.db.prepare('SELECT id,position FROM social_task_order').all();
 const positions=new Map(ordering.map(r=>[r.id,r.position]));
 const catalog=new Map(socialTasks.map(t=>[t.id,{...t,active:1,revision:0}]));
 for(const row of rows)catalog.set(row.id,row);
 return [...catalog.values()].map((t,i)=>({...t,position:positions.get(t.id)??i+1}))
  .sort((a,b)=>a.position-b.position).map((t,i)=>({...t,position:i+1})).filter(t=>all||t.active===1);
}
export async function saveSocialTask(store,market,actor,data){
 if(actor?.role!=='admin')throw new HttpError(403,'Admin access required.');
 const field=(name,max)=>{const v=data[name];if(typeof v!=='string'||!v.trim()||v.trim().length>max)throw new HttpError(400,`Enter a valid ${name}.`);return v.trim();};
 const title=field('title',90),description=field('description',300),url=field('url',2000),icon=field('icon',8);
 let link;try{link=new URL(url);}catch{throw new HttpError(400,'Enter a valid HTTPS link.');}
 if(link.protocol!=='https:'||link.username||link.password)throw new HttpError(400,'Enter a valid HTTPS link.');
 if(!Number.isSafeInteger(data.reward)||data.reward<1||data.reward>1000000)throw new HttpError(400,'Reward must be between 1 and 1000000 tPRU.');
 if(typeof data.active!=='boolean')throw new HttpError(400,'Choose active or paused.');
 return store.tx(async()=>{
 const catalog=await listSocialTasks(store,true),current=data.id?catalog.find(t=>t.id===data.id):null;
 if(data.id&&!current)throw new HttpError(404,'Social task not found.');
 if(current&&data.revision!==current.revision)throw new HttpError(409,'This task changed. Refresh before saving.');
 const id=current?.id||'social-'+randomUUID(),revision=(current?.revision||0)+1;
 const position=data.position??current?.position??catalog.length+1,max=catalog.length+(current?0:1);
 if(!Number.isSafeInteger(position)||position<1||position>max)throw new HttpError(400,`Display order must be a whole number from 1 to ${max}.`);
 const ordered=catalog.filter(t=>t.id!==id);
 ordered.splice(position-1,0,{id,title,description,url,icon,reward:data.reward,active:Number(data.active),revision});
 for(let index=0;index<ordered.length;index++){
  const task=ordered[index],before=catalog.find(t=>t.id===task.id);
  if(task.id!==id&&before.position!==index+1)task.revision++;
  if(task.id===id||before.position!==index+1)await store.db.prepare(`INSERT INTO social_task_catalog(id,title,description,url,icon,reward,active,revision) VALUES(?,?,?,?,?,?,?,?)
   ON CONFLICT(id) DO UPDATE SET title=excluded.title,description=excluded.description,url=excluded.url,icon=excluded.icon,reward=excluded.reward,active=excluded.active,revision=excluded.revision`).run(task.id,task.title,task.description,task.url,task.icon,task.reward,task.active,task.revision);
  await store.db.prepare('INSERT INTO social_task_order(id,position) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET position=excluded.position').run(task.id,index+1);
 }
 await market.audit(actor,current?'social_task_updated':'social_task_created',JSON.stringify({id,before:current,after:{title,description,url,icon,reward:data.reward,active:data.active,revision,position},order:ordered.map(t=>t.id)}));
 return {id,revision};
 });
}
export async function installSocialTasks(store){
  await store.db.exec(socialCatalogSchema);
  await store.db.exec('CREATE TABLE IF NOT EXISTS social_task_order(id TEXT PRIMARY KEY,position INTEGER NOT NULL)');
  await store.db.exec(`CREATE TABLE IF NOT EXISTS social_task_starts (
    user_id TEXT NOT NULL REFERENCES users(id),task_id TEXT NOT NULL,started_at BIGINT NOT NULL,
    PRIMARY KEY(user_id,task_id))`);
}
export async function socialStatus(store,uid){
  const starts=await store.db.prepare('SELECT task_id FROM social_task_starts WHERE user_id=?').all(uid);
  const rewards=await store.db.prepare("SELECT event_key FROM ledger WHERE user_id=? AND type='social'").all(uid);
  const keys=new Set(rewards.map(r=>r.event_key));
  const socialTasks=await listSocialTasks(store);
  return {startedSocialTaskIds:starts.map(r=>r.task_id),completedSocialTaskIds:socialTasks.filter(t=>keys.has(`social:${uid}:${t.id}`)).map(t=>t.id),socialTaskCount:socialTasks.length};
}
export async function socialAction(store,uid,data,claim=false){
  await store.requireOnboarding(uid);
  const task=(await listSocialTasks(store)).find(t=>t.id===data.taskId);
  if(!task)throw new HttpError(400,'Choose an available social task.');
  if(claim){
    if(data.confirmed!==true)throw new HttpError(400,'Confirm that you completed this task.');
    if(!await store.db.prepare('SELECT 1 FROM social_task_starts WHERE user_id=? AND task_id=?').get(uid,task.id))throw new HttpError(409,'Open the task before claiming your reward.');
    const awarded=await store.grant(uid,`social:${uid}:${task.id}`,'social',task.reward);
    return {awarded:awarded?task.reward:0,profile:await store.profile(uid)};
  }
  await store.db.prepare('INSERT OR IGNORE INTO social_task_starts(user_id,task_id,started_at) VALUES(?,?,?)').run(uid,task.id,store.now());
  return {profile:await store.profile(uid)};
}
